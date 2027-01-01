import { once } from "node:events";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const { pair, metadata, verifyInstalled } = createRequire(path.resolve("package.json"))("./scripts/windows-update-qa.cjs");
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

test("Windows upgrade QA authenticates both releases before installation", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "win-upgrade-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function setup(version: string) {
    const dir = path.join(root, version);
    mkdirSync(dir);
    writeFileSync(path.join(dir, `NamiCut-${version}-windows-x64-setup.exe`), version);
    return dir;
  }
  const old = setup("0.9.1"), next = setup("0.10.0"), synthetic = setup("99.0.0");
  const env = { NAMI_CANDIDATE_VERSION: "0.10.0", NAMI_PREVIOUS_SHA256: digest("0.9.1"),
    SETUP_HASH: digest("0.10.0").toUpperCase(), SIGNER: "Fixture signer" };
  const verified: string[] = [];
  const verify = (file: string) => verified.push(path.dirname(file));
  pair(old, next, env, verify);
  assert.deepEqual(verified, [old, next]);
  pair(next, synthetic, {}, () => assert.fail("Already authenticated in the signing job"));
  for (const change of [{ NAMI_PREVIOUS_SHA256: "" }, { NAMI_PREVIOUS_SHA256: digest("different") },
    { SETUP_HASH: digest("other") }, { SIGNER: "" }, { NAMI_CANDIDATE_VERSION: "1.0.0" }]) {
    assert.throws(() => pair(old, next, { ...env, ...change }, verify));
  }
  assert.throws(() => pair(old, next, env, () => { throw Error("wrong publisher"); }), /wrong publisher/);
  assert.throws(() => pair(next, old, env, verify), /upgrade/);
  assert.throws(() => pair(old, old, env, verify), /upgrade/);
  assert.throws(() => pair(old, setup("1.0.0-beta"), env, verify), /stable/);
  writeFileSync(path.join(next, "extra-setup.exe"), "");
  assert.throws(() => pair(old, next, env, verify), /one Windows installer/);
});

test("Windows update fixture recomputes the checksum for changed bytes", () => {
  const bytes = Buffer.from("installer changed");
  assert.throws(() => metadata({ version: "1.2.3\nextra: text", bytes }), /Invalid update version/);
  const yaml = metadata({ version: "1.2.3", bytes });
  assert.ok(yaml.startsWith("version: 1.2.3\n"));
  assert.ok(yaml.includes("sha512: " + createHash("sha512").update(bytes).digest("base64")));
});

test("Windows upgrade QA checks the installed candidate against current, older and tampered offers", async () => {
  const version = "1.1.0", previous = "1.0.0";
  async function simulate(fault = "") {
    let offered = "", checks = 0;
    const offers: string[] = [];
    async function call(name: string) {
      if (name === "updateDownload") return fault === "accepted" ? { phase: "ready" }
        : { phase: "error", message: fault === "checksum" ? "checksum failure" : "signature could not be verified" };
      assert.equal(name, "updateCheck");
      if (fault !== "cached") checks++;
      if (offered === "99.0.0" || (offered === previous && fault === "downgrade")) {
        return { phase: "available", version, next: { version: offered } };
      }
      return { phase: "latest", version };
    }
    await verifyInstalled({
      call, version, previous, real: Buffer.from("new"), changed: Buffer.from("changed"),
      readPrevious: () => Buffer.from("old"), count: () => checks,
      offer: (data: { version: string }) => { offered = data.version; offers.push(offered); },
    });
    return offers;
  }
  assert.deepEqual(await simulate(), [version, previous, "99.0.0"]);
  for (const fault of ["downgrade", "accepted", "checksum", "cached"]) await assert.rejects(simulate(fault));
});

const load = createRequire(path.resolve("package.json"));
const { installedProcess } = load("./scripts/windows-update-qa.cjs");

test("updater cleanup accepts an absent app and detects a failed stop", async () => {
  const fake = (count: string) => installedProcess(() => count, async () => {});
  await fake("0").stop();
  await assert.rejects(fake("1").stop(), /did not stop/);
  await assert.rejects(fake("").stop(), /Could not check/);
  await assert.rejects(installedProcess(() => { throw Error("access denied"); }).stop(), /access denied/);
});

if (process.platform === "win32") test("Windows cleanup stops only the temporary executable and can run twice", async t => {
  const { copyFileSync, realpathSync } = await import("node:fs");
  const { execFileSync, spawn } = await import("node:child_process");
  const dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "update cleanup ")));
  const exe = path.join(dir, "NamiCut.exe");
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  copyFileSync(process.execPath, exe);
  const app = installedProcess((cmd: string) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd],
    { env: { ...process.env, TARGET_EXE: exe }, encoding: "utf8", timeout: 15000 }).trim());
  await app.stop();
  const child = spawn(exe, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
  try {
    await once(child, "spawn");
    assert.equal(app.running(), true);
    await app.stop();
    await app.stop();
    assert.equal(app.running(), false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
});

test("tool replacement retries a busy folder and restores the old one on permanent failure", async t => {
  const { rename, readFile } = await import("node:fs/promises");
  const { replaceWindowsTools } = load("./scripts/replace-windows-tools.cjs");
  const root = mkdtempSync(path.join(os.tmpdir(), "tool-swap-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const incoming = path.join(root, "incoming"), target = path.join(root, "target");
  writeFileSync(target, "old");
  writeFileSync(incoming, "new");
  for (const [code, failures, expected] of [["EACCES", 1, 1], ["EPERM", 4, 4], ["EBUSY", 1, 2]] as const) {
    let attempts = 0;
    const task = replaceWindowsTools(incoming, target, async (a: string, b: string) => {
      if (a === incoming && ++attempts <= failures) throw Object.assign(Error("busy"), { code });
      await rename(a, b);
    });
    if (code === "EBUSY") await task;
    else await assert.rejects(task, { code });
    assert.equal(attempts, expected);
    assert.equal(await readFile(target, "utf8"), code === "EBUSY" ? "new" : "old");
  }
});
