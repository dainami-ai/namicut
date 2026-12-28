import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, chmod } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { Updates, resolveFeed, plainError, plainNotes, nothingPublished, newerVersion, ghToken, SIGN_IN, type Updater, type UpdateView } from "../apps/desktop/updates";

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
async function setup(o: { latest?: string; token?: string | null; blocked?: () => string; feed?: any } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nami-updates-"));
  const views: UpdateView[] = [], logs: string[] = [];
  const updater = fakeUpdater(o.latest ?? "0.3.1");
  const updates = new Updates({
    version: "0.3.0",
    feed: o.feed ?? { provider: "github", owner: "owner", repo: "repo", private: true },
    settingsFile: path.join(dir, "updates.json"),
    supported: true,
    loadUpdater: () => updater,
    token: async () => (o.token === undefined ? TOKEN : o.token),
    blocked: o.blocked ?? (() => ""),
    emit: (v) => views.push(v),
    log: (l) => logs.push(l),
  });
  return { dir, updates, updater, views, logs };
}

test("updates: check finds a newer release, downloads with progress, then restarts only when asked", async () => {
  const { dir, updates, updater, views } = await setup();
  try {
    const found = await updates.check();
    assert.equal(found.phase, "available");
    assert.deepEqual(found.next, { version: "0.3.1", notes: "Faster export" });
    assert.equal(updater.autoDownload, false, "never downloads on its own");
    assert.equal(updater.autoInstallOnAppQuit, false, "never installs on quit");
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
