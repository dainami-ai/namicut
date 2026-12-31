import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { PAGE_APPS, type PageApp } from "../packages/project-core/page";
import { blotatoSendsCover, fieldsFor, rowFields, sends, setValue, type Field, type Value } from "../packages/project-core/post-fields";
import { validatePack, type Pack, type PackApp } from "../packages/project-core/publish-pack";
import { buildPayload, readPost, storedPost } from "../packages/project-core/posts";
import { rowProblem } from "../packages/project-core/post-send";
import { blotatoBody, deliverProvider, valuesOf, type ProviderSender } from "../apps/desktop/providers";
import { manageOf } from "../apps/desktop/provider-manage";
import { SenderStore, type Vault } from "../apps/desktop/publishing";

/** One Blotato account per app (Facebook with a Page, Pinterest with a board, Discord with a channel, Google with a location). */
const ACCOUNT: Record<PageApp, string> = { youtube: "1001", tiktok: "1002", facebook: "1003", instagram: "1004", linkedin: "1005", x: "55", threads: "1006", pinterest: "66",
  bluesky: "1007", telegram: "1008", discord: "1009", googlebusiness: "1011" };
const PLACED: Partial<Record<PageApp, string>> = { facebook: "777", pinterest: "b1", discord: "1234567890123456789", googlebusiness: "accounts/1/locations/2" };
const bl: ProviderSender = {
  kind: "blotato", name: "Blotato", apps: [...PAGE_APPS],
  targets: Object.fromEntries(PAGE_APPS.map((app) => [app, [{ account: ACCOUNT[app], label: app, ...(PLACED[app] ? { page: PLACED[app] } : {}) }]])),
};
const pack = (row: PackApp): Pack => validatePack({
  version: 1, updatedAt: "", videoExportId: "e1",
  covers: [{ id: "ca", path: "publish-files/a.jpg", picked: true }, { id: "cb", path: "publish-files/b.jpg", picked: false }],
  titles: [{ id: "ta", text: "Title A" }, { id: "tb", text: "Title B" }],
  apps: [row], blocks: [], for: {},
});
/** A fresh row: what an old pack holds. YouTube needs a title to be sent at all. */
const fresh = (app: PageApp): PackApp => ({ app, on: true, text: `Text for ${app}`, ...(app === "youtube" ? { titleId: "ta" } : {}) });
const payloadOf = (p: Pack, when: string | null = null) => buildPayload(p, { reviewId: "rev1", project: "P", when, apps: [p.apps[0].app], videoFile: "v.mp4" });

/** A value that differs from the field's default, and what Blotato should then receive. */
function change(app: PageApp, f: Field): { v: Value; want: (target: any, body: any, cover: (url: string) => string) => void } {
  const at = (t: any) => t[f.wire!];
  switch (f.control) {
    case "switch": {
      const v = !f.default;
      return { v, want: (t) => assert.equal(at(t), f.not ? !v : v) };
    }
    case "seg": case "select": {
      const o = f.options!.find((x) => x.value !== f.default)!;
      return { v: o.value, want: (t) => assert.deepEqual(at(t), f.wire === "trial" ? { graduationStrategy: o.value } : o.wire ?? o.value) };
    }
    case "moment": return { v: "1500", want: (t) => assert.equal(at(t), 1500) };
    case "pick-title": return { v: "tb", want: (t) => assert.equal(at(t), "Title B") };
    case "pick-cover": return { v: "cb", want: (t, _b, cover) => assert.equal(cover(at(t)), "B") };
    case "text":
      if (f.key === "text") return { v: `Changed ${app}`, want: (_t, b) => assert.equal(b.post.content.text, `Changed ${app}`) };
      return { v: `Comment ${app}`, want: (t) => assert.equal(at(t), `Comment ${app}`) };
    case "line":
      if (f.list) return { v: "@one, two", want: (t) => assert.deepEqual(at(t), ["one", "two"]) };
      if (f.key === "extra.link") return { v: "https://example.com/x", want: (t) => assert.equal(at(t), "https://example.com/x") };
      return { v: `Words ${app}`, want: (t) => assert.equal(at(t), `Words ${app}`) };
    case "ab": throw new Error(`${f.label} is never sent`);
  }
}

test("acceptance 7: every field of every app, changed, arrives in the request the mock Blotato server receives", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-fields-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, "publish-files"));
  await fs.writeFile(path.join(dir, "publish-files/a.jpg"), "A");
  await fs.writeFile(path.join(dir, "publish-files/b.jpg"), "B");
  await fs.writeFile(path.join(dir, "v.mp4"), Buffer.alloc(1000, 1));
  const puts = new Map<string, string>();
  const posts: any[] = [];
  let n = 0, base = "";
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const u = req.url!;
    let body: unknown = {};
    if (req.method === "PUT") puts.set(`https://database.blotato.io${u}`, raw);
    else if (u === "/users/me/accounts") body = { items: PAGE_APPS.map((app) => ({ id: ACCOUNT[app], platform: app === "x" ? "twitter" : app })) };
    else if (u.endsWith("/subaccounts")) body = { items: [{ id: PLACED.facebook }] };
    else if (u.startsWith("/social/pinterest/boards?")) body = { items: [{ id: PLACED.pinterest }] };
    else if (u.startsWith("/integrations/oauth2/")) body = { items: [{ id: u.includes("/discord/") ? PLACED.discord : PLACED.googlebusiness, isActive: true }] };
    else if (u === "/media/uploads") { n++; body = { presignedUrl: `${base}/f/${n}`, publicUrl: `https://database.blotato.io/f/${n}` }; }
    else if (u === "/posts") { posts.push(JSON.parse(raw)); body = { postSubmissionId: `s${posts.length}` }; }
    res.writeHead(u === "/posts" || u === "/media/uploads" ? 201 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => new Promise((ok) => server.close(ok)));
  base = `http://127.0.0.1:${(server.address() as any).port}`;

  let walked = 0;
  for (const app of PAGE_APPS) {
    const { sent, hand } = fieldsFor("blotato", app);
    for (const f of sent) {
      const { v, want } = change(app, f);
      const p = pack(setValue(fresh(app), f.key, v));
      assert.deepEqual((p.apps[0] as any)[f.key] ?? p.apps[0].set?.[f.key] ?? (p.apps[0].extra as any)?.[f.key.slice(6)], v, `${app} ${f.key} is kept by the pack cleaner`);
      const r = await deliverProvider(bl, "k", payloadOf(p), { video: path.join(dir, "v.mp4"), folder: dir }, { base });
      assert.equal(r.posts[0].status, "sending", `${app} ${f.key}: ${r.posts[0].error ?? ""}`);
      const body = posts.at(-1);
      assert.equal(body.post.accountId, ACCOUNT[app]);
      assert.equal(body.post.content.platform, app === "x" ? "twitter" : app);
      assert.equal(body.post.content.mediaUrls.length, 1);
      assert.equal(puts.get(body.post.content.mediaUrls[0])?.length, 1000, `${app} gets the video`);
      want(body.post.target, body, (url) => puts.get(url) ?? "(not uploaded)");
      for (const h of hand) if (h.wire) assert.equal(h.wire in body.post.target, false, `${app} ${h.key} is by hand, not sent`);
      walked++;
    }
  }
  assert.equal(walked, PAGE_APPS.reduce((k, app) => k + fieldsFor("blotato", app).sent.length, 0));
  assert.ok(walked >= 42, `walked ${walked} fields`);
});

test("defaults equal what NamiCut sent before the table (a saved post goes out as it did)", () => {
  const body = (row: PackApp, cover?: string) => blotatoBody(bl, { ...payloadOf(pack(row)), cover: null }, { ...payloadOf(pack(row)).posts[0] }, { video: "v", ...(cover ? { cover } : {}) }).post.target;
  // Exactly the targets blotatoBody built before post-fields.ts (no cover uploaded).
  assert.deepEqual(body(fresh("youtube")), { targetType: "youtube", title: "Title A", privacyStatus: "public", shouldNotifySubscribers: true, isMadeForKids: false, containsSyntheticMedia: false });
  assert.deepEqual(body({ ...fresh("youtube"), privacy: "Unlisted", aiLabel: true }), { targetType: "youtube", title: "Title A", privacyStatus: "unlisted", shouldNotifySubscribers: false, isMadeForKids: false, containsSyntheticMedia: true });
  assert.deepEqual(body(fresh("tiktok")), { targetType: "tiktok", privacyLevel: "PUBLIC_TO_EVERYONE", disabledComments: false, disabledDuet: false, disabledStitch: false, isBrandedContent: false, isYourBrand: false, isAiGenerated: false });
  assert.deepEqual(body({ ...fresh("tiktok"), privacy: "Only me" }).privacyLevel, "SELF_ONLY");
  assert.deepEqual(body(fresh("instagram")), { targetType: "instagram", mediaType: "reel", shareToFeed: true });
  assert.deepEqual(body({ ...fresh("instagram"), extra: { comment: "Link in bio" } }, "https://c"), { targetType: "instagram", mediaType: "reel", shareToFeed: true, coverImageUrl: "https://c", firstComment: "Link in bio" });
  assert.deepEqual(body(fresh("facebook")), { targetType: "facebook", pageId: "777", mediaType: "reel" });
  assert.deepEqual(body(fresh("linkedin")), { targetType: "linkedin" });
  assert.deepEqual(body(fresh("x")), { targetType: "twitter" });
  assert.deepEqual(body(fresh("threads")), { targetType: "threads" });
  assert.deepEqual(body({ ...fresh("pinterest"), titleId: "ta", extra: { link: "https://e.com" } }), { targetType: "pinterest", boardId: "b1", title: "Title A", link: "https://e.com" });
  // The four apps added later: text and the video, plus the channel or location where the app needs one.
  assert.deepEqual(body(fresh("bluesky")), { targetType: "bluesky" });
  assert.deepEqual(body(fresh("telegram")), { targetType: "telegram" });
  assert.deepEqual(body(setValue(setValue(fresh("telegram"), "silent", true), "protect", true)), { targetType: "telegram", disableNotification: true, protectContent: true });
  assert.deepEqual(body(fresh("discord")), { targetType: "discord", channelId: "1234567890123456789" });
  assert.deepEqual(body(fresh("googlebusiness")), { targetType: "googlebusiness", locationId: "accounts/1/locations/2" });
  // The only new default: YouTube now gets its thumbnail when there is a cover.
  assert.equal(body(fresh("youtube"), "https://t").thumbnailUrl, "https://t");
});

test("an Instagram story leaves out the caption, cover, grid and first comment; the row hides them too", () => {
  const row = setValue({ ...fresh("instagram"), extra: { comment: "c" } }, "postAs", "story");
  const p = pack(row);
  const b = blotatoBody(bl, payloadOf(p), payloadOf(p).posts[0], { video: "v", cover: "https://c" });
  assert.deepEqual(b.post.target, { targetType: "instagram", mediaType: "story", shareToFeed: false });
  assert.equal(b.post.content.text, "");
  assert.deepEqual(rowFields("blotato", p.apps[0]).sent.map((f) => f.key), ["postAs", "collaborators", "aiLabel"]);
  // The hidden cover is not uploaded either: only a row that sends its cover asks for the upload.
  assert.equal(blotatoSendsCover("instagram", valuesOf(payloadOf(p).posts[0])), false);
  const reel = pack(fresh("instagram"));
  assert.equal(blotatoSendsCover("instagram", valuesOf(payloadOf(reel).posts[0])), true);
  assert.equal(blotatoSendsCover("x", {}), false, "an app without a cover field");
});

test("one fact, one place: who posts the first comment, and which fields each route sends", () => {
  assert.deepEqual(PAGE_APPS.filter((a) => sends("blotato", a, "extra.comment")), ["instagram", "facebook"]);
  assert.deepEqual(rowFields("blotato", fresh("youtube")).hand.map((f) => f.key), ["extra.tags", "extra.comment", "abTest"]);
  for (const app of PAGE_APPS) {
    assert.equal(fieldsFor("webhook", app).hand.length, 0, "a webhook gets the whole payload");
    assert.equal(fieldsFor("manual", app).sent.length, 0, "by hand, you do everything");
  }
});

test("old packs open unchanged; the cleaner keeps coverId and set and refuses another app's setting", () => {
  const old = {
    version: 4, updatedAt: "2026-12-01T00:00:00.000Z", videoExportId: "e1",
    covers: [{ id: "ca", path: "publish-files/a.jpg", picked: true }], titles: [{ id: "ta", text: "T" }],
    apps: [{ app: "youtube", on: true, text: "d", titleId: "ta", privacy: "Unlisted", aiLabel: false, extra: { tags: "a, b", comment: "hi" } }, { app: "tiktok", on: false, text: "c", privacy: "Friends" }],
    blocks: [], for: {},
  };
  assert.deepEqual(validatePack(structuredClone(old)), old);
  const withSet = structuredClone(old) as any;
  withSet.apps[0].coverId = "ca";
  withSet.apps[0].set = { notify: false, madeForKids: true };
  assert.deepEqual(validatePack(structuredClone(withSet)), withSet);
  assert.throws(() => validatePack({ ...withSet, apps: [{ ...withSet.apps[0], set: { replyControl: "everyone" } }] }), /no setting "replyControl"/);
  assert.throws(() => validatePack({ ...withSet, apps: [{ ...withSet.apps[0], set: { notify: "yes" } }] }), /true or false/);
  assert.equal(validatePack({ ...withSet, covers: [] }).apps[0].coverId, undefined, "a removed cover is dropped from its rows");
});

test("a retired service: its saved connection is dropped once with a notice; its records stay as history, never moved or cancelled", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-retired-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const vault: Vault = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() };
  await fs.writeFile(path.join(dir, "publishing.json"), JSON.stringify({ schemaVersion: 1, senders: [
    { id: "old1", kind: "old-service", name: "Old Service", url: "", authKind: "header", apps: ["instagram"] },
    { id: "b1", kind: "blotato", name: "Blotato", url: "", authKind: "header", apps: ["youtube"], targets: { youtube: [{ account: "1001", label: "me" }] } },
  ] }));
  await fs.writeFile(path.join(dir, "publishing-secrets.bin"), JSON.stringify({ old1: "x", b1: "y" }));
  const notices: string[][] = [];
  const store = new SenderStore(dir, vault, undefined, undefined, (names) => notices.push(names));
  assert.deepEqual((await store.list()).map((s) => s.id), ["b1"]);
  assert.deepEqual((await store.list()).map((s) => s.id), ["b1"]);
  assert.deepEqual(notices, [["Old Service"]], "one notice");
  assert.deepEqual(Object.keys(JSON.parse(await fs.readFile(path.join(dir, "publishing-secrets.bin"), "utf8"))), ["b1"], "its key is removed");

  const raw = { id: "p1", app: "instagram", reviewId: "r1", packVersion: 1, exportId: "e1", senderKind: "old-service", senderName: "Old Service", senderId: "old1", by: "user",
    status: "scheduled", scheduledAt: "2027-01-02T10:00:00.000Z", externalId: "job:9", createdAt: "2026-12-20T10:00:00.000Z", updatedAt: "2026-12-20T10:00:00.000Z" };
  const read = readPost(raw);
  assert.equal(read.status, "scheduled");
  assert.deepEqual(manageOf(read.senderKind), { move: false, edit: false, cancel: false });
  assert.deepEqual(storedPost(read), raw, "written back as it was");
});

test("the four new apps: Telegram's two More switches, and the pre-send check asks for a channel or location", () => {
  assert.deepEqual(fieldsFor("blotato", "telegram").sent.map((f) => [f.key, f.wire, f.more ?? false]), [["text", "text", false], ["silent", "disableNotification", true], ["protect", "protectContent", true]]);
  for (const app of ["bluesky", "discord", "googlebusiness"] as PageApp[]) assert.deepEqual(fieldsFor("blotato", app).sent.map((f) => f.key), ["text"], app);
  const p = pack(fresh("discord"));
  assert.equal(rowProblem(p, fresh("discord"), "blotato", false), "Pick a channel in Blotato");
  assert.equal(rowProblem(p, fresh("googlebusiness"), "blotato", false), "Pick a location in Blotato");
  assert.equal(rowProblem(p, fresh("bluesky"), "blotato", false), null, "Bluesky needs no place");
  assert.equal(rowProblem(p, { ...fresh("bluesky"), text: "x".repeat(301) }, "blotato"), "Text is over 300");
  assert.equal(rowProblem(p, fresh("discord"), "blotato", true), null);
});
