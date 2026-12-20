import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { channelList, channelKey, coverTile, defaultPostTime, exportChoices, sendGroups, senderFor, setChannel, stageBox, type ConnectionInfo } from "../packages/project-core/posting";
import type { DeliveryManifest, ExportRecord } from "../packages/project-core/delivery";
import { PostingStore } from "../apps/desktop/posting";
import { SenderStore, type Vault } from "../apps/desktop/publishing";

const blotato: ConnectionInfo = { id: "b1", kind: "blotato", name: "Blotato", apps: ["youtube", "tiktok"], targets: { youtube: { label: "@calvinhia" }, tiktok: { label: "@calvin" } } };
const upload: ConnectionInfo = { id: "u1", kind: "upload-post", name: "Upload-Post", apps: ["youtube", "instagram"], targets: { youtube: { label: "Calvin" }, instagram: { label: "@calvin.hia" } } };
const hook: ConnectionInfo = { id: "w1", kind: "webhook", name: "My n8n", apps: ["linkedin"] };

test("each app posts through one channel: the first connection unless Settings says otherwise", () => {
  const list = channelList([blotato, upload, hook]);
  assert.equal(list.length, 5);
  assert.equal(senderFor("youtube", list)?.connectionId, "b1", "two connections offer YouTube: the first one sends it");
  assert.equal(list.find((c) => c.key === channelKey("u1", "youtube"))?.on, false);
  assert.equal(senderFor("instagram", list)?.connectionId, "u1");
  assert.equal(senderFor("linkedin", list)?.handle, undefined, "a webhook has no account name");
  assert.equal(senderFor("youtube", list)?.handle, "@calvinhia");
  assert.equal(senderFor("x", list), null, "no connection: by hand");
});

test("switching a channel on in Settings turns the app's other channel off", () => {
  let sw = setChannel(channelList([blotato, upload]), {}, channelKey("u1", "youtube"), true);
  let list = channelList([blotato, upload], sw);
  assert.equal(senderFor("youtube", list)?.connectionId, "u1");
  assert.equal(list.filter((c) => c.app === "youtube" && c.on).length, 1);
  sw = setChannel(list, sw, channelKey("u1", "youtube"), false);
  list = channelList([blotato, upload], sw);
  assert.equal(senderFor("youtube", list), null, "both switched off: YouTube is posted by hand");
  assert.throws(() => setChannel(list, sw, "gone:youtube", true), /isn't set up/);
});

test("Post groups the switched-on apps by who sends them", () => {
  const list = channelList([blotato, upload, hook]);
  assert.deepEqual(sendGroups(["youtube", "instagram", "x", "tiktok", "linkedin"], list), [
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
  assert.deepEqual(coverTile(1080, 1920), { width: 68, height: 120 });
  assert.deepEqual(coverTile(1920, 1080), { width: 176, height: 99 });
  assert.deepEqual(coverTile(1080, 1080), { width: 114, height: 114 });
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
  await store.write({ channels: { "w1:youtube": false, "bad key": true } as any });
  const back = await new PostingStore(dir).read();
  assert.deepEqual(back, { askBeforePosting: false, channels: { "w1:youtube": false } });
  assert.equal(await fs.readFile(path.join(dir, "publishing.json"), "utf8"), saved, "no migration of saved senders");
  // An existing sender is read as a connection with its channel.
  const vault: Vault = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() };
  const senders = new SenderStore(dir, vault);
  assert.deepEqual(channelList(await senders.list(), back.channels).map((c) => [c.key, c.connectionName, c.on]), [["w1:youtube", "My n8n", false]]);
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
  assert.equal(senderFor("youtube", channelList(list))?.connectionName, "First renamed");
});

test("Schedule… never starts in the past", () => {
  for (const [h, m] of [[3, 57], [3, 0], [23, 30]]) {
    const now = new Date(2026, 11, 21, h, m);
    const d = defaultPostTime(now);
    assert.equal(d.getMinutes(), 0);
    assert.ok(d.getTime() - now.getTime() >= 3600e3, `${h}:${m} → ${d.toString()}`);
  }
});
