import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { Updates, resolveFeed, type Updater } from "../apps/desktop/updates";

const load = createRequire(path.resolve("package.json"));
const pkg = load("./package.json");
const feed = resolveFeed(pkg.build.publish);
const github = { provider: "github", owner: "dainami-ai", repo: "namicut" };

test("packaged updates use only the public release feed and keep npm publishing disabled", () => {
  assert.equal(pkg.private, true);
  assert.deepEqual(pkg.build.publish, [{ ...github, releaseType: "release" }]);
  assert.deepEqual(feed, { ...github, private: false });
  assert.deepEqual(resolveFeed(pkg.build.publish, "http://127.0.0.1:8210/"), { provider: "generic", url: "http://127.0.0.1:8210/" });
  for (const url of ["http://127.0.0.1.example.org", "http://user@localhost/", "https://example.org"])
    assert.deepEqual(resolveFeed(pkg.build.publish, url), feed);
});

// Exercise the installed electron-updater GitHub provider. Its entire transport is in memory.
for (const [platform, channel, suffix] of [["darwin", "latest-mac.yml", "arm64-mac.zip"], ["win32", "latest.yml", "windows-x64-setup.exe"]]) {
  test(`public ${platform} checks and downloads without a CLI login or credentials`, async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "public-update-"));
    const { createClient } = load("electron-updater/out/providerFactory");
    const base = "/dainami-ai/namicut/releases";
    const asset = `NamiCut-1.2.3-${suffix}`;
    const requests: string[] = [];
    const executor = {
      async request({ hostname, path, headers = {} }: { hostname: string; path: string; headers?: object }) {
        assert.equal(hostname, "github.com");
        assert.ok(!Object.keys(headers).some(key => /authorization|cookie/i.test(key)));
        requests.push(path);
        if (path === base + ".atom") return `<feed><entry><link href="https://github.com${base}/tag/v1.2.3"/></entry></feed>`;
        if (path === base + "/latest") return '{"tag_name":"v1.2.3"}';
        assert.equal(path, base + "/download/v1.2.3/" + channel);
        return `version: 1.2.3\npath: ${asset}\nsha512: fixture\nreleaseNotes: Faster saves\n`;
      },
    };
    let client: ReturnType<typeof createClient>, info: { version: string }, tokens = 0, downloads = 0;
    const updater: Updater = {
      autoDownload: true, autoInstallOnAppQuit: true, allowPrerelease: true, allowDowngrade: true, logger: null,
      setFeedURL(options) {
        assert.deepEqual(options, github);
        client = createClient(options, updater, { platform, executor });
      },
      async checkForUpdates() {
        info = await client.getLatestVersion();
        return { updateInfo: info };
      },
      async downloadUpdate() {
        downloads++;
        assert.equal(client.fileExtraDownloadHeaders, null);
        assert.equal(client.resolveFiles(info)[0].url.href, `https://github.com${base}/download/v1.2.3/${asset}`);
      },
      quitAndInstall() { assert.fail("no installations in this test"); },
      on() {},
    };
    const updates = new Updates({
      version: "1.2.2", feed, settingsFile: path.join(dir, "updates.json"), supported: true,
      loadUpdater: () => updater, token: async () => { tokens++; return null; }, blocked: () => "", emit() {},
    });
    t.after(async () => { updates.stop(); await rm(dir, { recursive: true, force: true }); });
    const result = await updates.check();
    assert.equal(result.phase, "available", result.message);
    assert.deepEqual(result.next, { version: "1.2.3", notes: "Faster saves" });
    assert.equal(requests.length, 3);
    assert.equal(downloads, 0);
    assert.equal((await updates.download()).phase, "ready");
    assert.equal(downloads, 1);
    assert.equal(tokens, 0);
  });
}

test("the signed Mac bundle must match the release commit even when versions match", () => {
  const { signedConfig } = load("./scripts/pack-signed.cjs");
  const { checkMacBuild } = load("./scripts/release-assets.cjs");
  const head = "a".repeat(40);
  const { extendInfo } = signedConfig({ revision: head }).mac;
  assert.deepEqual(extendInfo, { ...pkg.build.mac.extendInfo, NamiCutBuildCommit: head });
  const plist: Record<string, string | undefined> = { ...extendInfo, CFBundleShortVersionString: pkg.version };
  const verify = () => checkMacBuild((key: string) => plist[key], pkg.version, head);
  verify();
  for (const stale of ["b".repeat(40), head.slice(0, 7), "", undefined]) {
    plist.NamiCutBuildCommit = stale;
    assert.throws(verify, /release commit/);
  }
});

test("bundled metadata must be public and pin the expected Windows publisher", async t => {
  const { checkBundle } = load("./scripts/release-assets.cjs");
  const dir = await mkdtemp(path.join(os.tmpdir(), "bundle-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "app-update.yml");
  const write = (extra = {}) => writeFile(file, JSON.stringify({ ...github, releaseType: "release", ...extra }));
  await write();
  checkBundle(file);
  assert.throws(() => checkBundle(file, "Publisher"), /publisher/);
  await write({ publisherName: ["Publisher"] });
  checkBundle(file, "Publisher");
  assert.throws(() => checkBundle(file, "Other"), /publisher/);
  for (const override of [{ private: true }, { token: "fake" }, { owner: "other" }, { host: "example.org" }, { releaseType: "draft" }]) {
    await write(override);
    assert.throws(() => checkBundle(file), /anonymous/);
  }
});

test("only owner dispatches on canonical main can use signing permissions, independent of visibility", () => {
  const yaml = createRequire(load.resolve("electron-updater"))("js-yaml");
  const read = (file: string) => readFileSync(".github/workflows/" + file, "utf8");
  const signing = yaml.load(read("private-desktop.yml"));
  assert.deepEqual(signing.on, { workflow_dispatch: null });
  assert.deepEqual(signing.permissions, { contents: "read" });
  const signer = signing.jobs.package;
  assert.deepEqual(signer.permissions, { contents: "read", "id-token": "write" });
  assert.deepEqual(signer.if.split(/\s*&&\s*/), [
    "github.event_name == 'workflow_dispatch'", "github.repository == 'dainami-ai/namicut'",
    "github.repository_id == '1488683800'", "github.actor_id == '167511299'",
    "github.run_attempt == '1'", "github.ref == 'refs/heads/main'",
  ]);
  for (const [name, job] of Object.entries<any>(signing.jobs)) {
    if (name !== "package") {
      assert.equal(job.permissions, undefined);
      assert.doesNotMatch(JSON.stringify(job), /secrets\.|azure\/login/);
    }
    for (const step of job.steps) {
      if (step.uses?.startsWith("actions/checkout")) {
        assert.equal(step.with["persist-credentials"], false);
        assert.equal(step.with.ref, "${{ env.REVISION }}");
      }
      if (step.uses?.startsWith("actions/upload-artifact")) assert.doesNotMatch(step.with.path, /windows-next/);
    }
  }
  const portable = read("portable.yml");
  assert.deepEqual(yaml.load(portable).permissions, { contents: "read" });
  assert.doesNotMatch(portable, /pull_request_target|secrets\.|id-token|azure\/login|contents: write/);
});

test("required check fails closed when a trusted portable run did not succeed", () => {
  const yaml = createRequire(load.resolve("electron-updater"))("js-yaml");
  const workflow = yaml.load(readFileSync(".github/workflows/portable.yml", "utf8"));
  assert.equal(workflow.on.pull_request.paths, undefined);
  const { portable, gate } = workflow.jobs;
  assert.match(portable.if, /github.event.pull_request.head.repo.id == github.event.repository.id/);
  assert.match(portable.if, /github.actor_id == '167511299'/);
  assert.deepEqual(portable.strategy.matrix.os, ["windows-2025", "ubuntu-24.04"]);
  assert.equal(portable.steps[0].with.ref, "${{ github.sha }}");
  assert.equal(gate.needs, "portable");
  assert.equal(gate.if, "always()");
  assert.equal(gate.steps.length, 1);
  assert.equal(gate.steps[0].run, 'test "${{ needs.portable.result }}" = success');
});
