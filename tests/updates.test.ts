import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, chmod } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { Updates, resolveFeed, plainError, plainNotes, nothingPublished, newerVersion, ghToken, SIGN_IN, type Updater, type UpdateView } from "../apps/desktop/updates";

const { changelogEntry } = createRequire(path.resolve("package.json"))("./scripts/changelog.cjs");
const TOKEN = "gho_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
function fakeUpdater(latest: string, notes: unknown = "<p>Faster export</p>") {
  const listeners = new Map<string, ((...a: any[]) => void)[]>();
  const u: Updater & { feeds: any[]; installs: number; fire: (e: string, ...a: any[]) => void } = {
    autoDownload: true, autoInstallOnAppQuit: true, allowPrerelease: true, allowDowngrade: true, logger: null,
    feeds: [], installs: 0,
    setFeedURL(o) { this.feeds.push(o); },
    async checkForUpdates() { return { updateInfo: { version: latest, releaseNotes: notes }, isUpdateAvailable: newerVersion(latest, "0.3.0") }; },
    async downloadUpdate() { u.fire("download-progress", { percent: 42.4 }); u.fire("update-downloaded", { version: latest }); return []; },
    quitAndInstall() { this.installs++; },
    on(e, l) { listeners.set(e, [...(listeners.get(e) || []), l]); return u; },
    fire(e, ...a) { for (const l of listeners.get(e) || []) l(...a); },
  };
  return u;
}
type Setup = { latest?: string; token?: string | null; blocked?: () => string; feed?: any; version?: string; supported?: boolean; news?: string[]; saved?: object; now?: () => number; prepared?: () => Promise<unknown> };
async function setup(o: Setup = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nami-updates-"));
  if (o.saved) await writeFile(path.join(dir, "updates.json"), JSON.stringify(o.saved));
  const cleared: number[] = [];
  const views: UpdateView[] = [], logs: string[] = [];
  const updater = fakeUpdater(o.latest ?? "0.3.1");
  const updates = new Updates({
    version: o.version ?? "0.3.0",
    news: o.news ?? [],
    now: o.now,
    prepared: o.prepared,
    clearDownload: async () => { cleared.push(1); },
    feed: o.feed ?? { provider: "github", owner: "owner", repo: "repo", private: true },
    settingsFile: path.join(dir, "updates.json"),
    supported: o.supported ?? true,
    loadUpdater: () => updater,
    token: async () => (o.token === undefined ? TOKEN : o.token),
    blocked: o.blocked ?? (() => ""),
    emit: (v) => views.push(v),
    log: (l) => logs.push(l),
  });
  return { dir, updates, updater, views, logs, cleared };
}

test("updates: check finds a newer release, downloads with progress, then restarts only when asked", async () => {
  const { dir, updates, updater, views } = await setup();
  try {
    const found = await updates.check();
    assert.equal(found.phase, "available");
    assert.deepEqual(found.next, { version: "0.3.1", notes: "Faster export" });
    assert.equal(updater.autoDownload, false, "a check by hand does not download");
    assert.equal(updater.autoInstallOnAppQuit, true, "closing the app installs a downloaded update");
    assert.equal(updater.allowPrerelease, false, "full releases only");
    assert.ok(views.some((v) => v.phase === "checking"));
    const done = await updates.download();
    assert.equal(done.phase, "ready");
    assert.ok(views.some((v) => v.phase === "downloading" && v.percent === 42), "progress is reported");
    assert.equal(updater.installs, 0, "downloading never restarts the app");
    updates.install();
    assert.equal(updater.installs, 1);
    assert.ok(JSON.parse(await readFile(path.join(dir, "updates.json"), "utf8")).lastChecked > 0);
  } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

test("updates: up to date, and no newer version is offered as an update", async () => {
  const { dir, updates } = await setup({ latest: "0.3.0" });
  try { assert.equal((await updates.check()).phase, "latest"); }
  finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

test("updates: without a GitHub CLI login the private feed asks to sign in, without crashing", async () => {
  const { dir, updates, updater } = await setup({ token: null });
  try {
    const v = await updates.check();
    assert.equal(v.phase, "signin");
    assert.equal(v.message, SIGN_IN);
    assert.equal(updater.feeds.length, 0, "no request without a token");
  } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

test("updates: the token is used for the request but never reaches the UI state, settings file or logs", async () => {
  const { dir, updates, updater, views, logs } = await setup();
  try {
    await updates.check();
    assert.equal(updater.feeds[0].token, TOKEN);
    (updater.logger as any).info(`GET https://api.github.com with token ${TOKEN}`);
    updater.checkForUpdates = async () => { throw new Error(`HttpError: 500 for token ${TOKEN}\n    at stack (file.js:1:1)`); };
    const failed = await updates.check();
    assert.equal(failed.phase, "error");
    assert.ok(!failed.message!.includes("at stack"), "no stack trace");
    const everything = JSON.stringify(views) + logs.join("\n") + (await readFile(path.join(dir, "updates.json"), "utf8"));
    assert.ok(!everything.includes(TOKEN), "token leaked");
    assert.ok(logs.some((l) => l.includes("[hidden]")));
  } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

test("updates: restart is refused while recording or exporting, with a one-line reason", async () => {
  let reason = "Finish the recording first.";
  const { dir, updates, updater } = await setup({ blocked: () => reason });
  try {
    await updates.check();
    await updates.download();
    assert.equal(updates.state().blocked, "Finish the recording first.");
    assert.throws(() => updates.install(), /Finish the recording first/);
    reason = "Wait for exports to finish.";
    assert.throws(() => updates.install(), /Wait for exports/);
    assert.equal(updater.installs, 0);
    reason = "";
    updates.install();
    assert.equal(updater.installs, 1);
  } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

test("updates: the automatic-check setting persists and defaults to on", async () => {
  const { dir, updates } = await setup();
  try {
    await updates.start(60_000);
    assert.equal(updates.state().auto, true);
    await updates.setAuto(false);
    assert.equal(JSON.parse(await readFile(path.join(dir, "updates.json"), "utf8")).auto, false);
  } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

test("updates: feed config, local test feed is loopback only, development builds are unsupported", () => {
  const configured = [{ provider: "github", owner: "o", repo: "r", private: true, releaseType: "release" }];
  assert.deepEqual(resolveFeed(configured), { provider: "github", owner: "o", repo: "r", private: true });
  assert.deepEqual(resolveFeed({ provider: "github", owner: "o", repo: "r" }), { provider: "github", owner: "o", repo: "r", private: false });
  assert.deepEqual(resolveFeed(configured, "http://127.0.0.1:8123/feed/"), { provider: "generic", url: "http://127.0.0.1:8123/feed/" });
  assert.deepEqual(resolveFeed(configured, "https://example.com/feed/"), resolveFeed(configured), "non-loopback test feeds are ignored");
  assert.equal(resolveFeed(null), null);
  const dev = new Updates({ version: "0.3.0", feed: resolveFeed(configured), settingsFile: "/nonexistent", supported: false, loadUpdater: () => { throw new Error("not loaded"); }, blocked: () => "", emit: () => {} });
  assert.equal(dev.state().phase, "unsupported");
});

test("updates: plain messages and notes", () => {
  assert.equal(plainError(Object.assign(new Error("Unable to find latest version on GitHub (https://api.github.com/x), please ensure a production release exists: HttpError: 404"), { code: "ERR_UPDATER_LATEST_VERSION_NOT_FOUND" })), "No update has been published yet.");
  assert.equal(plainError(new Error("net::ERR_INTERNET_DISCONNECTED")), "Can't reach the update server. Check your connection and try again.");
  assert.equal(plainError(new Error("connect ECONNREFUSED 127.0.0.1:8123")), "Can't reach the update server. Check your connection and try again.");
  assert.equal(plainError(new Error("Code signature at URL file:///x did not pass validation: code failed to satisfy specified code requirement(s)")), "The update's signature could not be verified, so it was not installed.");
  assert.equal(plainError(new Error("sha512 checksum mismatch, expected a, got b")), "The download was damaged. Try again.");
  assert.equal(plainNotes("<h2>What's new</h2><ul><li>Faster export</li><li>Fixes</li></ul>"), "What's new · Faster export · Fixes");
  assert.ok(plainNotes("x".repeat(400)).length <= 280);
  assert.ok(newerVersion("0.3.91", "0.3.90") && newerVersion("1.0.0", "0.9.9") && !newerVersion("0.3.0", "0.3.0") && !newerVersion("0.2.9", "0.3.0"));
});

test("updates: gh token is read from the GitHub CLI, and a missing or signed-out gh gives null", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nami-gh-"));
  try {
    const gh = path.join(dir, "gh");
    await writeFile(gh, `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo ${TOKEN} && exit 0\nexit 1\n`);
    await chmod(gh, 0o755);
    assert.equal(await ghToken([gh]), TOKEN);
    await writeFile(gh, `#!/bin/sh\necho "no oauth token found" >&2\nexit 1\n`);
    assert.equal(await ghToken([gh]), null);
    assert.equal(await ghToken([path.join(dir, "missing")]), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("updates: a release without update files reads as nothing to install, not an error", async () => {
  const { dir, updates, updater } = await setup();
  try {
    updater.checkForUpdates = async () => { throw Object.assign(new Error("Cannot find latest-mac.yml in the release https://github.com/o/r/releases/tag/v0.3.0"), { code: "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND" }); };
    const v = await updates.check();
    assert.equal(v.phase, "none");
    assert.equal(v.message, "The latest release (v0.3.0) has no update for this Mac yet.");
    assert.match(nothingPublished(new Error("Cannot find latest.yml in the latest release artifacts (https://github.com/o/r/releases/download/v0.3.0/latest.yml)")) ?? "", /No update has been published/);
    assert.match(plainError(new Error("New version 9.0.0 is not signed by the application owner: publisherNames: X")), /signature could not be verified/);
    assert.equal(nothingPublished(new Error("HttpError: 401 Bad credentials please ensure a production release exists")), null, "auth failures stay errors");
    assert.equal(plainNotes("Faster exports.\nClearer messages"), "Faster exports. Clearer messages");
  } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

test("updates: unavailable public releases never suggest signing in", async () => {
  const { dir, updates, updater } = await setup({ feed: { provider: "github", owner: "o", repo: "r" }, token: null });
  try {
    for (const status of [401, 403, 404]) {
      updater.checkForUpdates = async () => { throw new Error(`HttpError: ${status} https://github.com/o/r/releases.atom`); };
      const view = await updates.check();
      assert.equal(view.phase, "error");
      assert.doesNotMatch(view.message!, /login|sign in|gh auth|https:/i);
    }
    assert.match(plainError(new Error("GitHub 401"), [TOKEN]), /gh auth login/);
  } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

const settled = async (updates: Updates, phase: string) => {
  for (let i = 0; i < 200 && updates.state().phase !== phase; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(updates.state().phase, phase);
};
const savedSettings = async (dir: string) => JSON.parse(await readFile(path.join(dir, "updates.json"), "utf8"));

test("updates: the automatic check downloads in the background and never restarts the app", async () => {
  const { dir, updates, updater } = await setup();
  try {
    await updates.start(0);
    await settled(updates, "ready");
    assert.equal(updater.installs, 0);
  } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

test("updates: with automatic updates off nothing is checked or downloaded", async () => {
  const { dir, updates, updater } = await setup({ saved: { auto: false, lastChecked: null } });
  try {
    await updates.start(0);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(updates.state().phase, "idle");
    assert.equal(updater.feeds.length, 0);
  } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

test("updates: damaged settings turn automatic updates off and are kept until the person chooses again", async () => {
  for (const damaged of ['{"auto":fal', "null", '{"lastChecked":1}']) {
    const { dir, updates, updater } = await setup();
    const file = path.join(dir, "updates.json");
    try {
      await writeFile(file, damaged);
      await updates.start(0);
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(updates.state().auto, false, damaged);
      assert.equal(updater.feeds.length, 0, damaged);
      await updates.check();
      assert.equal(await readFile(file, "utf8"), damaged, "a check by hand leaves the file alone");
      await updates.setAuto(true);
      assert.equal((await savedSettings(dir)).auto, true);
    } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
  }
});

test("updates: an update is ready only when the system can install it on close", async () => {
  let done = () => {}, broken = (_: Error) => {};
  const { dir, updates } = await setup({ prepared: () => new Promise<void>((yes, no) => { done = yes; broken = no; }) });
  try {
    await updates.check();
    const first = updates.download();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(updates.state().phase, "downloading");
    broken(new Error("Code signature did not pass validation"));
    assert.equal((await first).phase, "error");
    await updates.check();
    const second = updates.download();
    await new Promise((r) => setTimeout(r, 20));
    done();
    assert.equal((await second).phase, "ready");
  } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

test("updates: a failure while the system prepares a ready update is reported", async () => {
  const { dir, updates, updater } = await setup();
  try {
    await updates.check();
    await updates.download();
    updater.fire("error", new Error("Code signature did not pass validation"));
    assert.equal(updates.state().phase, "error");
  } finally { updates.stop(); await rm(dir, { recursive: true, force: true }); }
});

test("updates: closing the ready card is remembered for that version only", async () => {
  const first = await setup();
  try {
    await first.updates.check();
    await first.updates.download();
    assert.equal(first.updates.state().later, false);
    await first.updates.notice("later");
    assert.equal(first.updates.state().later, true);
    assert.equal(first.updates.state().phase, "ready", "the update itself stays ready");
    const saved = await savedSettings(first.dir);
    for (const [latest, later] of [["0.3.1", true], ["0.3.2", false]] as const) {
      const again = await setup({ latest, saved });
      try {
        await again.updates.start(0);
        await settled(again.updates, "ready");
        assert.equal(again.updates.state().later, later, latest);
      } finally { again.updates.stop(); await rm(again.dir, { recursive: true, force: true }); }
    }
  } finally { first.updates.stop(); await rm(first.dir, { recursive: true, force: true }); }
});

test("updates: news shows after an update until it is closed, never on a fresh install or a development build", async () => {
  const news = ["Faster export"];
  const fresh = await setup({ news });
  const dev = await setup({ news, supported: false, saved: { auto: true, lastChecked: 1 } });
  // 0.17.0 and older saved no version.
  const updated = await setup({ news, saved: { auto: true, lastChecked: 1 } });
  try {
    await fresh.updates.start(60_000);
    assert.equal(fresh.updates.state().news, undefined);
    await dev.updates.start(60_000);
    assert.equal(dev.updates.state().news, undefined);
    await updated.updates.start(60_000);
    assert.deepEqual(updated.updates.state().news, { items: news, star: true });
    const reopened = await setup({ news, saved: await savedSettings(updated.dir) });
    await reopened.updates.start(60_000);
    assert.ok(reopened.updates.state().news, "still there after a restart when nobody closed it");
    await reopened.updates.notice("news");
    assert.equal(reopened.updates.state().news, undefined);
    const closed = await setup({ news, saved: await savedSettings(reopened.dir) });
    await closed.updates.start(60_000);
    assert.equal(closed.updates.state().news, undefined);
    for (const x of [reopened, closed]) { x.updates.stop(); await rm(x.dir, { recursive: true, force: true }); }
  } finally { for (const x of [fresh, dev, updated]) { x.updates.stop(); await rm(x.dir, { recursive: true, force: true }); } }
});

test("updates: the star is asked for at most every 14 days and never again after a click", async () => {
  const day = 86_400_000, start = 1_800_000_000_000;
  const ask = async (saved: object, now: number, version: string) => {
    const x = await setup({ news: ["Faster export"], saved, version, now: () => now });
    await x.updates.start(60_000);
    return x;
  };
  const end = async (x: Awaited<ReturnType<typeof ask>>) => { x.updates.stop(); const saved = await savedSettings(x.dir); await rm(x.dir, { recursive: true, force: true }); return saved; };
  const one = await ask({ auto: true, lastChecked: 1 }, start, "0.3.0");
  assert.equal(one.updates.state().news!.star, true);
  await one.updates.notice("news");
  const two = await ask(await end(one), start + 3 * day, "0.3.1");
  assert.equal(two.updates.state().news!.star, false);
  await two.updates.notice("news");
  const three = await ask(await end(two), start + 15 * day, "0.3.2");
  assert.equal(three.updates.state().news!.star, true);
  await three.updates.notice("star");
  assert.equal(three.updates.state().news!.star, false, "the card stays, the star row goes");
  await three.updates.notice("news");
  const four = await ask(await end(three), start + 90 * day, "0.3.3");
  assert.equal(four.updates.state().news!.star, false);
  await end(four);
});

test("updates: the used download is cleared once, on the first start of a new version", async () => {
  const fresh = await setup();
  const first = await setup({ saved: { auto: true, lastChecked: 1 } });
  try {
    await fresh.updates.start(60_000);
    assert.equal(fresh.cleared.length, 0);
    await first.updates.start(60_000);
    assert.equal(first.cleared.length, 1);
    const again = await setup({ saved: await savedSettings(first.dir) });
    await again.updates.start(60_000);
    assert.equal(again.cleared.length, 0);
    again.updates.stop(); await rm(again.dir, { recursive: true, force: true });
  } finally { for (const x of [fresh, first]) { x.updates.stop(); await rm(x.dir, { recursive: true, force: true }); } }
});

test("updates: news comes from the first three changes of the version's changelog entry", () => {
  const text = "# Log\n\n## 0.3.1 — 2027-01-02 — Newer\n\n1. Other\n\n## 0.3.0 — 2027-01-01 — Title — more\n\n1. One.\n2. Two.\n3. Three.\n4. Four.\n\nKnown limits — None.\n\n[Full release on GitHub](https://example.com)\n";
  const entry = changelogEntry(text, "0.3.0");
  assert.equal(entry.title, "Title — more");
  assert.deepEqual(entry.items.slice(0, 3), ["One", "Two", "Three"]);
  assert.ok(entry.body.startsWith("1. One.") && entry.body.endsWith("Known limits — None."));
  assert.equal(changelogEntry(text, "9.9.9"), null);
  // Windows checkouts end lines with \r\n. The card after an update never showed there.
  assert.deepEqual(changelogEntry(text.replaceAll("\n", "\r\n"), "0.3.0"), entry);
});
