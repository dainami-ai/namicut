import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { goLabel, rowProblem, routeOf, sendBox } from "../packages/project-core/post-send";
import { HAND, rowChannels, rowMissing, type Channel } from "../packages/project-core/posting";
import { applyPackOps, startPack, type PackApp } from "../packages/project-core/publish-pack";
import { blotatoBody, nextSlot, type ProviderSender } from "../apps/desktop/providers";

const pack = { videoExportId: "e1", titles: [{ id: "t1", text: "A title" }, { id: "t2", text: " " }] };
const yt = (o: Partial<PackApp> = {}): PackApp => ({ app: "youtube", on: true, text: "Hello", titleId: "t1", ...o });

test("pre-send check: a video, a picked title, text and comment within limits, a place where the app needs one", () => {
  assert.equal(rowProblem(pack, yt(), "blotato"), null);
  assert.equal(rowProblem({ ...pack, videoExportId: null }, yt(), "blotato"), "Pick a video");
  assert.equal(rowProblem(pack, yt({ titleId: undefined }), "blotato"), "Pick a title");
  assert.equal(rowProblem(pack, yt({ titleId: "t2" }), "blotato"), "Pick a title", "a blank title is no title");
  assert.equal(rowProblem(pack, yt({ text: "x".repeat(5001) }), "blotato"), "Text is over 5000");
  assert.equal(rowProblem(pack, { app: "instagram", on: true, text: "", extra: { comment: "x".repeat(2201) } }, "blotato"), "Comment is over 2200");
  assert.equal(rowProblem(pack, { app: "instagram", on: true, text: "", set: { postAs: "story" }, extra: { comment: "x".repeat(2201) } }, "blotato"), null, "a Story sends no comment");
  assert.equal(rowProblem(pack, { app: "facebook", on: true, text: "Hi" }, "blotato", false), "Pick a page in Blotato");
  assert.equal(rowProblem(pack, { app: "facebook", on: true, text: "Hi" }, "blotato", true), null);
  assert.equal(rowProblem(pack, { app: "facebook", on: true, text: "Hi" }, "webhook", false), null, "only Blotato needs the place");
  assert.equal(rowProblem(pack, yt({ titleId: undefined, text: "x".repeat(6000) }), "manual"), null, "by hand nothing is sent, so nothing is checked but the video");
  assert.equal(rowProblem({ ...pack, videoExportId: null }, yt(), "manual"), "Pick a video");
});

test("send box: by hand only has nothing to time; service rows get the time picker", () => {
  assert.deepEqual(sendBox([]), { kind: "connect", hand: 0 });
  assert.deepEqual(sendBox([{ route: "manual", problem: null }, { route: "manual", problem: null }]), { kind: "connect", hand: 2 });
  assert.deepEqual(sendBox([{ route: "blotato", problem: null }]), { kind: "auto", go: 1, held: 0, hand: 0 });
  assert.deepEqual(sendBox([{ route: "blotato", problem: "Pick a title" }, { route: "blotato", problem: null }, { route: "manual", problem: null }]), { kind: "auto", go: 1, held: 1, hand: 1 });
  assert.deepEqual(sendBox([{ route: "blotato", problem: "Pick a title" }]), { kind: "auto", go: 0, held: 1, hand: 0 }, "a held row still means a connection: no Connect button");
  assert.equal(routeOf(null), "manual");
  assert.equal(routeOf({ kind: "blotato" }), "blotato");
});

test("one Post button: it names what the press does, never the apps", () => {
  assert.equal(goLabel({ auto: 2, hand: 1, timed: false, again: false }), "Post", "account rows go, then the by-hand list opens");
  assert.equal(goLabel({ auto: 1, hand: 0, timed: true, again: false }), "Schedule");
  assert.equal(goLabel({ auto: 1, hand: 0, timed: false, again: true }), "Post again");
  assert.equal(goLabel({ auto: 1, hand: 0, timed: true, again: true }), "Schedule again");
  assert.equal(goLabel({ auto: 0, hand: 2, timed: true, again: false }), "Post by hand", "only by-hand rows on: no time");
  assert.equal(goLabel({ auto: 0, hand: 0, timed: false, again: false }), "Post");
});

test("route: By hand on a row keeps it off its connection and never reads as missing", () => {
  const ch: Channel = { key: "c1:youtube:a1", app: "youtube", connectionId: "c1", connectionName: "Blotato", kind: "blotato", account: "a1", handle: "Calvin", on: true };
  let p = applyPackOps(startPack("e1", [{ app: "youtube" }]), [{ op: "app.set", app: "youtube", text: "Hi" }], { by: "user" });
  assert.equal(rowChannels(p.apps, [ch]).get("youtube")?.key, ch.key);
  p = applyPackOps(p, [{ op: "app.route", app: "youtube", account: null, to: HAND }], { by: "user" });
  assert.equal(p.apps[0].account, HAND);
  assert.equal(p.apps[0].text, "Hi", "the row keeps its text");
  const r = rowChannels(p.apps, [ch]);
  assert.equal(r.get("youtube|hand"), null);
  assert.equal(rowMissing(p.apps[0], r), false);
  p = applyPackOps(p, [{ op: "app.route", app: "youtube", account: HAND, to: ch.key }], { by: "user" });
  assert.equal(rowChannels(p.apps, [ch]).get(`youtube|${ch.key}`)?.key, ch.key);
});

const sender: ProviderSender = { kind: "blotato", name: "Blotato", apps: ["youtube"], targets: { youtube: [{ account: "a1", label: "Calvin" }] } };
const payload = (o: object) => ({ reviewId: "r1", project: "P", when: null, video: { exportId: "e1", file: "v.mp4" }, cover: null, posts: [], ...o });

test("next free slot: the request says useNextFreeSlot and no time; a picked time says scheduledTime", () => {
  const p = { app: "youtube" as const, text: "Hi", title: "T", privacy: "Public" };
  const slot = blotatoBody(sender, payload({ slot: true }), p, { video: "v" });
  assert.equal((slot as any).useNextFreeSlot, true);
  assert.equal((slot as any).scheduledTime, undefined);
  const at = blotatoBody(sender, payload({ when: "2099-01-01T09:00:00.000Z" }), p, { video: "v" });
  assert.equal((at as any).scheduledTime, "2099-01-01T09:00:00.000Z");
  assert.equal((at as any).useNextFreeSlot, undefined);
});

test("next free slot: each account's own time from Blotato, null when it has no slot", async () => {
  const seen: any[] = [];
  const server = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
      const body = JSON.parse(b); seen.push({ url: req.url, key: req.headers["blotato-api-key"], body });
      const ok = body.accountId === "a1";
      res.writeHead(ok ? 201 : 500, { "content-type": "application/json" });
      res.end(JSON.stringify(ok ? { slot: { slotId: "s1", slotTime: "2099-01-01T18:00:00Z" } } : { message: "No slots" }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}/v2`;
  try {
    assert.equal(await nextSlot("k", "youtube", { account: "a1", label: "x" }, { base }), "2099-01-01T18:00:00.000Z");
    assert.equal(await nextSlot("k", "facebook", { account: "a2", label: "x", page: "p1" }, { base }), null);
    assert.deepEqual(seen.map((x) => [x.url, x.key, x.body]), [
      ["/v2/schedule/slots/next-available", "k", { platform: "youtube", accountId: "a1", subaccountId: null }],
      ["/v2/schedule/slots/next-available", "k", { platform: "facebook", accountId: "a2", subaccountId: "p1" }],
    ]);
  } finally { server.close(); }
});
