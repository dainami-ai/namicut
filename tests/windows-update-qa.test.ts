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
