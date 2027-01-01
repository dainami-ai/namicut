import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { addable, channelList, channelKey, coverTile, defaultPostTime, exportChoices, rowChannels, rowMissing, sendGroups, setChannel, stageBox, startRows, type Channel, type ConnectionInfo } from "../packages/project-core/posting";
import type { DeliveryManifest, ExportRecord } from "../packages/project-core/delivery";
import type { PageApp } from "../packages/project-core/page";
import { addCover, applyPackOps, emptyPack, replaceCover, rowOf } from "../packages/project-core/publish-pack";
import { buildPayload } from "../packages/project-core/posts";
import { PostingStore } from "../apps/desktop/posting";
import { SenderStore, connectionInfo, type Vault } from "../apps/desktop/publishing";

const blotato: ConnectionInfo = { id: "b1", kind: "blotato", name: "Blotato", apps: ["youtube", "tiktok"], targets: { youtube: [{ id: "y1", label: "@samplecreator" }], tiktok: [{ id: "t1", label: "@sample" }] } };
const upload: ConnectionInfo = { id: "u1", kind: "blotato", name: "Team Blotato", apps: ["youtube", "instagram"], targets: { youtube: [{ id: "me/Sample", label: "Sample" }], instagram: [{ id: "me/sample.creator", label: "@sample.creator" }] } };
const hook: ConnectionInfo = { id: "w1", kind: "webhook", name: "My n8n", apps: ["linkedin"] };
/** The app's sender for a plain row (no account). */
const senderFor = (app: PageApp, list: Channel[]) => rowChannels([{ app }], list).get(app) ?? null;

test("each app posts through one channel unless Settings says otherwise (a setup from before accounts reads as it was)", () => {
  const list = channelList([blotato, upload, hook]);
  assert.equal(list.length, 5);
  assert.equal(senderFor("youtube", list)?.connectionId, "b1", "two connections offer YouTube: the first one sends it");
  assert.equal(list.find((c) => c.key === channelKey("u1", "youtube", "me/Sample"))?.on, false);
  assert.equal(senderFor("instagram", list)?.connectionId, "u1");
  assert.equal(senderFor("linkedin", list)?.handle, undefined, "a webhook has no account name");
  assert.equal(senderFor("linkedin", list)?.key, "w1:linkedin", "a webhook keeps its old key");
  assert.equal(senderFor("youtube", list)?.handle, "@samplecreator");
  assert.equal(senderFor("x", list), null, "no connection: by hand");
  // Old switches (connection:app) still count for that connection's first account.
  const old = channelList([blotato, upload], { "b1:youtube": false });
  assert.equal(senderFor("youtube", old)?.connectionId, "u1");
});

test("several accounts of one app can be on; switching one on keeps the others as they are", () => {
  let sw = setChannel(channelList([blotato, upload]), {}, channelKey("u1", "youtube", "me/Sample"), true);
  let list = channelList([blotato, upload], sw);
  assert.deepEqual(list.filter((c) => c.app === "youtube" && c.on).map((c) => c.connectionId), ["b1", "u1"], "both YouTube accounts are on");
  sw = setChannel(list, sw, channelKey("b1", "youtube", "y1"), false);
  sw = setChannel(channelList([blotato, upload], sw), sw, channelKey("u1", "youtube", "me/Sample"), false);
  list = channelList([blotato, upload], sw);
  assert.equal(senderFor("youtube", list), null, "both switched off: YouTube is posted by hand");
  assert.throws(() => setChannel(list, sw, "gone:youtube", true), /isn't set up/);
});

const two: ConnectionInfo = { id: "b2", kind: "blotato", name: "Blotato", apps: ["instagram"], targets: { instagram: [{ id: "i1", label: "@sample.creator" }, { id: "i2", label: "@example.studio" }] } };
const up2: ConnectionInfo = { id: "u2", kind: "blotato", name: "Team Blotato", apps: ["instagram"], targets: { instagram: [{ id: "i1", label: "@Sample.Creator" }, { id: "p2/demovideo", label: "@example.video" }] } };

test("the same account through two connections is only on once", () => {
  let list = channelList([two, up2], { [channelKey("b2", "instagram", "i1")]: true, [channelKey("b2", "instagram", "i2")]: true, [channelKey("u2", "instagram", "i1")]: true });
  assert.deepEqual(list.filter((c) => c.on).map((c) => c.key), ["b2:instagram:i1", "b2:instagram:i2"], "@sample.creator via Team Blotato stays off");
  const sw = setChannel(list, {}, "u2:instagram:i1", true);
  list = channelList([two, up2], sw);
  assert.deepEqual(list.filter((c) => c.on).map((c) => c.key), ["b2:instagram:i2", "u2:instagram:i1"], "turning it on turns the Blotato one off");
});

test("rows: each posts to its account; a plain row takes the app's first on account no other row has", () => {
  const list = channelList([two, up2], { "b2:instagram:i1": true, "b2:instagram:i2": true });
  const rows = [{ app: "instagram" as const }, { app: "instagram" as const, account: "b2:instagram:i1" }, { app: "instagram" as const, account: "b2:instagram:gone" }, { app: "x" as const }];
  const to = rowChannels(rows, list);
  assert.equal(to.get("instagram")?.key, "b2:instagram:i2", "the plain row skips the account another row names");
  assert.equal(to.get("instagram|b2:instagram:i1")?.key, "b2:instagram:i1");
  assert.equal(rowMissing(rows[2], to), true, "an account that's gone is missing");
  assert.equal(to.get("x"), null, "no connection: by hand");
  assert.deepEqual(sendGroups(rows.filter((r) => !rowMissing(r, to)), to), [
    { connectionId: "b2", apps: ["instagram", "instagram|b2:instagram:i1"] },
    { connectionId: null, apps: ["x"] },
  ]);
  // A new video starts with a row per switched-on account; an app with one account gets its plain row.
  assert.deepEqual(startRows(list, ["youtube"]), [{ app: "instagram", account: "b2:instagram:i1" }, { app: "instagram", account: "b2:instagram:i2" }]);
  assert.deepEqual(startRows(channelList([blotato]), ["x"]), [{ app: "youtube" }, { app: "tiktok" }]);
  assert.deepEqual(startRows([], ["x"]), [{ app: "x" }], "nothing connected: the apps it's made for");
  // Add app: accounts not on the video yet, the same account once, then by-hand apps.
  const add = addable([{ app: "instagram", account: "b2:instagram:i1" }], list);
  assert.deepEqual(add.filter((x) => x.channel).map((x) => x.channel!.key), ["b2:instagram:i2", "u2:instagram:p2/demovideo"], "@sample.creator (already on) isn't offered again via Team Blotato");
  assert.ok(add.some((x) => x.app === "tiktok" && !x.channel), "an app with no connection is By hand");
});

test("Post groups the switched-on apps by who sends them", () => {
  const list = channelList([blotato, upload, hook]);
  const rows = (["youtube", "instagram", "x", "tiktok", "linkedin"] as const).map((app) => ({ app }));
  assert.deepEqual(sendGroups(rows, rowChannels(rows, list)), [
    { connectionId: "b1", apps: ["youtube", "tiktok"] },
    { connectionId: "u1", apps: ["instagram"] },
    { connectionId: null, apps: ["x"] },
    { connectionId: "w1", apps: ["linkedin"] },
  ]);
});

test("the export select names exports without file names or ids", () => {
  const rec = (id: string, day: number, extra: Partial<ExportRecord> = {}): ExportRecord => ({
    id, path: `exports/${id}-very-long-file-name.mp4`, revision: 1, createdAt: `2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z`,
    duration: 42_000_000, width: 1080, height: 1920, fps: 30, bytes: 42_100_000, ...extra,
  });
  const d: DeliveryManifest = { schemaVersion: 2, finalExportId: "exp_b2", exports: [rec("exp_a1", 14), rec("exp_b2", 16), rec("exp_c3", 18), rec("exp_s4", 18, { kind: "subtitles", format: "srt" })] };
  const rows = exportChoices(d);
  assert.deepEqual(rows.map((r) => r.name), ["Final", "Export 3", "Export 1", "Subtitles"]);
  for (const r of rows) assert.ok(!r.name.includes(r.record.id) && !r.name.includes(".mp4"));
});

test("covers and the preview follow the video's shape, one tile size per project", () => {
  assert.deepEqual(coverTile(1080, 1920), { width: 84, height: 149 });
  assert.deepEqual(coverTile(1080, 1920, true), { width: 68, height: 120 });
  assert.deepEqual(coverTile(1080, 1350), { width: 112, height: 112 });
  assert.deepEqual(coverTile(1920, 1080), { width: 112, height: 63 });
  assert.deepEqual(coverTile(1080, 1080), { width: 112, height: 112 });
  assert.deepEqual(stageBox(1080, 1920), { width: 360, height: 480, videoWidth: 270, videoHeight: 480 });
  assert.deepEqual(stageBox(1920, 1080), { width: 360, height: 203, videoWidth: 360, videoHeight: 203 });
  assert.deepEqual(stageBox(1080, 1080), { width: 360, height: 360, videoWidth: 360, videoHeight: 360 });
});

test("posting settings: Ask before posting is on until turned off, and saved senders stay untouched", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-posting-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const saved = JSON.stringify({ schemaVersion: 1, senders: [{ id: "w1", kind: "webhook", name: "My n8n", url: "http://localhost:5678/hook", authKind: "none", apps: ["youtube"] }] });
  await fs.writeFile(path.join(dir, "publishing.json"), saved);
  const store = new PostingStore(dir);
  assert.equal((await store.read()).askBeforePosting, true);
  await store.write({ askBeforePosting: false });
  await store.write({ channels: { "w1:youtube": false, "bad key": true, "up-1:instagram:sample/sample.creator": true } as any });
  assert.deepEqual((await new PostingStore(dir).read()).channels, { "w1:youtube": false, "up-1:instagram:sample/sample.creator": true }, "an account's switch is kept");
  await store.write({ channels: { "w1:youtube": false } });
  const back = await new PostingStore(dir).read();
  assert.deepEqual(back, { askBeforePosting: false, channels: { "w1:youtube": false } });
  assert.equal(await fs.readFile(path.join(dir, "publishing.json"), "utf8"), saved, "no migration of saved senders");
  // An existing sender is read as a connection with its channel.
  const vault: Vault = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() };
  const senders = new SenderStore(dir, vault);
  assert.deepEqual(channelList((await senders.list()).map(connectionInfo), back.channels).map((c) => [c.key, c.connectionName, c.on]), [["w1:youtube", "My n8n", false]]);
});

test("editing a sender keeps its place, so it keeps posting the apps it posted", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-order-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const vault: Vault = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() };
  const ok = async () => ({ ok: true, status: 200, ms: 1, posts: [] });
  const store = new SenderStore(dir, vault, ok as any);
  const a = { kind: "webhook", name: "First", url: "http://localhost:1/a", authKind: "none", apps: ["youtube"] };
  const b = { kind: "webhook", name: "Second", url: "http://localhost:1/b", authKind: "none", apps: ["youtube"] };
  await store.test(a); const first = await store.save(a);
  await store.test(b); await store.save(b);
  await store.save({ ...first, name: "First renamed" });
  const list = await store.list();
  assert.deepEqual(list.map((s) => s.name), ["First renamed", "Second"]);
  assert.equal(senderFor("youtube", channelList(list.map(connectionInfo)))?.connectionName, "First renamed");
});

test("Schedule… never starts in the past", () => {
  for (const [h, m] of [[3, 57], [3, 0], [23, 30]]) {
    const now = new Date(2026, 11, 21, h, m);
    const d = defaultPostTime(now);
    assert.equal(d.getMinutes(), 0);
    assert.ok(d.getTime() - now.getTime() >= 3600e3, `${h}:${m} → ${d.toString()}`);
  }
});

test("replace a full pack’s cover in place without changing the selected slot", () => {
  const p = ["a", "b", "c"].reduce((draft, name) => addCover(draft, `publish-files/${name}.jpg`), emptyPack());
  const [a, b, c] = p.covers;
  p.apps = [
    { app: "youtube", on: true, text: "", coverId: b.id },
    { app: "instagram", on: true, text: "", coverId: c.id },
    { app: "facebook", on: false, text: "", coverId: b.id },
    { app: "linkedin", on: true, text: "" },
  ];
  const next = replaceCover(p, b.id, "publish-files/frame.jpg");
  const replacement = next.covers[1].id;
  assert.notEqual(replacement, b.id);
  assert.deepEqual(next.apps.map(row => row.coverId), [replacement, c.id, replacement, undefined]);
  assert.equal(p.apps[0].coverId, b.id);
  assert.deepEqual(next.covers, [a, { id: next.covers[1].id, path: "publish-files/frame.jpg", picked: false }, c]);
  assert.equal(p.covers[1].path, "publish-files/b.jpg");
  assert.throws(() => replaceCover(next, b.id, "publish-files/stale.jpg"), /changed/);
  assert.throws(() => replaceCover(p, a.id, "../external.jpg"), /publish/);
  assert.equal(replaceCover(next, a.id, "publish-files/new.jpg").covers[0].picked, true);
});

test("two replacements keep each account’s thumbnail independent of a later default change", () => {
  const p = addCover(addCover(emptyPack(), "publish-files/a.jpg"), "publish-files/b.jpg");
  p.videoExportId = "video1";
  p.apps = [
    { app: "instagram", account: "first", text: "One", on: true, coverId: p.covers[0].id },
    { app: "instagram", account: "second", text: "Two", on: true, coverId: p.covers[1].id },
    { app: "instagram", account: "third", text: "Three", on: true },
  ];
  const options = { reviewId: "review1", project: "Example", when: null, apps: p.apps.map(rowOf), videoFile: "v.mp4" };
  const before = buildPayload(p, options);
  const once = replaceCover(p, p.covers[0].id, "publish-files/frame.jpg");
  const twice = replaceCover(once, once.covers[0].id, "publish-files/image.jpg");
  const changed = applyPackOps(twice, [{ op: "cover.pick", id: twice.covers[1].id }], { by: "user" });
  const after = buildPayload(changed, options);
  assert.deepEqual(after.posts.map(row => row.cover), ["publish-files/image.jpg", "publish-files/b.jpg", "publish-files/b.jpg"]);
  assert.deepEqual(before.posts.map(row => row.cover), ["publish-files/a.jpg", "publish-files/b.jpg", "publish-files/a.jpg"]);
});

test("an explicit route through two connections cannot submit to the same destination twice", () => {
  const connections = (id: string) => [blotato, { ...blotato, id: "other", apps: ["youtube" as const], targets: { youtube: [{ id, label: "Renamed" }] } }];
  const groups = (id: string) => {
    const channels = channelList(connections(id)).filter(c => c.app === "youtube");
    const rows = channels.map(c => ({ app: c.app, account: c.key }));
    return sendGroups(rows, rowChannels(rows, channels));
  };
  assert.throws(() => groups("y1"), /twice|duplicate/i);
  assert.equal(groups("y2").length, 2);
});

test("identical display labels cannot merge distinct destinations", () => {
  const second = { ...blotato, id: "other", targets: { youtube: [{ id: "y2", label: "@samplecreator" }] } };
  const list = channelList([blotato, second], { "b1:youtube:y1": true, "other:youtube:y2": true });
  assert.equal(list.filter(c => c.app === "youtube" && c.on).length, 2);
});
