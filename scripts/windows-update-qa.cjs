// Shared by the disposable Windows runner and the offline QA fixtures. No product imports.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

function installer(dir) {
  const files = fs.readdirSync(dir).filter(name => /-setup\.exe$/i.test(name));
  assert.equal(files.length, 1, "Expected one Windows installer");
  const match = /^NamiCut-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-windows-x64-setup\.exe$/.exec(files[0]);
  assert.ok(match && match[1].split(".").map(Number).every(Number.isSafeInteger), "Expected a stable x64 setup filename");
  const file = path.join(dir, files[0]);
  assert.ok(fs.lstatSync(file).isFile(), "Expected a regular installer");
  return { version: match[1], file };
}

function pair(from, to, env, verifySigner) {
  const previous = installer(from), candidate = installer(to);
  const a = previous.version.split(".").map(Number), b = candidate.version.split(".").map(Number);
  const first = b.findIndex((n, i) => n !== a[i]);
  assert.ok(first >= 0 && b[first] > a[first], "Expected an upgrade");
  // The synthetic pair is already authenticated by the signing job before this driver runs.
  if (candidate.version !== "99.0.0" || env.NAMI_PREVIOUS_SHA256 !== undefined || env.NAMI_CANDIDATE_VERSION !== undefined) {
    assert.equal(candidate.version, env.NAMI_CANDIDATE_VERSION, "Unexpected release candidate");
    assert.ok(env.SIGNER?.trim(), "Missing expected signer");
    for (const [build, digest] of [[previous, env.NAMI_PREVIOUS_SHA256], [candidate, env.SETUP_HASH]]) {
      assert.match(digest || "", /^[a-fA-F0-9]{64}$/, "Missing installer digest");
      assert.equal(createHash("sha256").update(fs.readFileSync(build.file)).digest("hex"), digest.toLowerCase(), "Installer digest mismatch");
      verifySigner(build.file);
    }
  }
  return { previous, candidate };
}

function metadata({ version, bytes }) {
  // Emit a canonical numeric triplet, never arbitrary text from a filename.
  const parts = version.split(".").map(Number);
  assert.ok(parts.length === 3 && parts.every(Number.isSafeInteger) && parts.every(n => n >= 0)
    && parts.join(".") === version, "Invalid update version");
  // Recompute even for the damaged file so the signature check, not a checksum mismatch, must reject it.
  const sha512 = createHash("sha512").update(bytes).digest("base64");
  return `version: ${parts.join(".")}\nfiles:\n  - url: setup.exe\n    sha512: ${sha512}\n    size: ${bytes.length}\npath: setup.exe\nsha512: ${sha512}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`;
}

async function refuseChanged(call, version) {
  const offer = await call("updateCheck");
  assert.equal(offer.phase, "available", JSON.stringify(offer));
  assert.equal(offer.next?.version, version);
  const view = await call("updateDownload");
  assert.equal(view.phase, "error", "A changed file was accepted: " + JSON.stringify(view));
  assert.match(view.message, /signature could not be verified/);
}

async function verifyInstalled({ call, version, previous, real, changed, readPrevious, offer, count }) {
  for (const current of [version, previous]) {
    offer({ version: current, bytes: current === version ? real : readPrevious() });
    const before = count();
    const view = await call("updateCheck");
    assert.ok(count() > before, "Installed app did not read the test feed");
    assert.equal(view.version, version);
    assert.equal(view.phase, "latest", JSON.stringify(view));
    assert.equal(view.next, undefined);
  }
  // The old app drove the upgrade. Exercise signature enforcement by the new app as well.
  if (version !== "99.0.0") {
    offer({ version: "99.0.0", bytes: changed });
    await refuseChanged(call, "99.0.0");
  }
}

// The installation path is unique to this test. Never stop other copies of the editor.
function installedProcess(powershell, delay = require("node:timers/promises").setTimeout) {
  const select = 'Get-Process -ErrorAction Stop | Where-Object { $_.Path -eq $env:TARGET_EXE }';
  const running = () => {
    const count = powershell(`@(${select}).Count`);
    assert.match(count, /^\d+$/, "Could not check the installed app");
    return count !== "0";
  };
  async function stop() {
    powershell(`${select} | Stop-Process -Force -ErrorAction Stop`);
    for (let i = 0; i < 50 && running(); i++) await delay(200);
    assert.equal(running(), false, "The installed app did not stop");
  }
  return { running, stop };
}

module.exports = { installedProcess, pair, metadata, refuseChanged, verifyInstalled };
