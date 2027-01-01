const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { withScratch } = require("../scripts/scratch.cjs");
const { appleAccess, promote, notarizeBundle } = require("../scripts/pack-signed.cjs");

function sandbox(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "run-test-"));
  const old = process.env.TMPDIR;
  process.env.TMPDIR = base;
  t.after(() => {
    if (old === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = old;
    fs.rmSync(base, { recursive: true, force: true });
  });
  return base;
}

test("overlapping runs remove only their own files and never follow links", async t => {
  const base = sandbox(t);
  const original = path.join(base, "original.mov");
  fs.writeFileSync(original, "keep");
  await withScratch(async first => {
    const preview = path.join(first, "preview");
    fs.writeFileSync(preview, "busy");
    let other;
    await withScratch(async second => {
      other = second;
      fs.symlinkSync(first, path.join(second, "another run"));
      fs.symlinkSync(original, path.join(second, "linked media"));
      fs.writeFileSync(path.join(second, "export.mp4"), "test");
    });
    assert.equal(fs.existsSync(other), false);
    assert.equal(fs.readFileSync(preview, "utf8"), "busy");
  });
  assert.deepEqual(fs.readdirSync(base), ["original.mov"]);
  assert.equal(fs.readFileSync(original, "utf8"), "keep");
});

test("a renamed run replaced by a folder or symlink is left alone", async t => {
  sandbox(t);
  for (const link of [false, true]) {
    let replacement;
    await assert.rejects(withScratch(async root => {
      fs.renameSync(root, root + "-old");
      if (link) fs.symlinkSync(root + "-old", root);
      else fs.mkdirSync(root);
      replacement = path.join(root, "keep");
      fs.writeFileSync(replacement, "outside");
    }), /folder changed/);
    assert.equal(fs.readFileSync(replacement, "utf8"), "outside");
  }
});

test("a successful worker can use its files until exit and leaves no profile or media", t => {
  const base = sandbox(t);
  const worker = `
    const fs = require('node:fs'), path = require('node:path');
    for (const folder of [process.env.NAMI_USER_DATA, process.env.NAMI_AGENT_HOME]) {
      if (path.dirname(folder) !== process.env.TMPDIR) throw Error("profile outside run");
      fs.mkdirSync(folder);
    }
    const clip = path.join(process.env.TMPDIR, 'clip.mp4');
    fs.writeFileSync(clip, "generated");
    process.on('exit', () => fs.readFileSync(clip));
  `;
  const result = spawnSync(process.execPath, ["-e",
    `require('./scripts/scratch.cjs').runTest(['-e', ${JSON.stringify(worker)}])`],
    { encoding: "utf8", timeout: 10000 });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(base), []);
});

test("worker failure and interruption retain diagnostics with the exit status", t => {
  const base = sandbox(t);
  for (const [exit, expected] of [["process.exit(17)", 17], ["process.kill(process.pid, 'SIGTERM')", 143]]) {
    const worker = `
      const fs = require('node:fs'), path = require('node:path');
      fs.writeFileSync(path.join(process.env.TMPDIR, 'diagnostic'), 'saved');
      ${exit};
    `;
    const result = spawnSync(process.execPath, ["-e",
      `require('./scripts/scratch.cjs').runTest(['-e', ${JSON.stringify(worker)}])`],
      { encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, expected, result.stderr);
    const retained = result.stderr.match(/Retained for investigation \(\d+ KiB\): (.+)/)?.[1];
    assert.equal(path.dirname(retained), base);
    assert.equal(fs.readFileSync(path.join(retained, "diagnostic"), "utf8"), "saved");
  }
});

test("notary input survives failures and is removed only after stapling", async t => {
  const base = sandbox(t);
  const release = path.join(base, "release");
  fs.mkdirSync(release);
  const bundle = path.join(release, "NamiCut.app");
  const files = ["notary-input.zip", "NamiCut.app", "update.zip", "update.zip.blockmap", "latest-mac.yml"];
  for (const file of files)
    fs.writeFileSync(path.join(release, file), "keep");
  for (const fail of ["history", "submit", "invalid", "staple", null]) {
    let archive;
    const calls = [];
    const result = notarizeBundle(bundle, [], (tool, args) => {
      if (tool === "/usr/bin/ditto") {
        archive = args.at(-1);
        assert.equal(args.at(-2), bundle);
        assert.notEqual(path.dirname(archive), release);
        fs.writeFileSync(archive, "temporary");
        return;
      }
      calls.push(args[1]);
      assert.equal(fs.readFileSync(archive, "utf8"), "temporary");
      if (args[1] !== "history") assert.equal(args[2], args[1] === "submit" ? archive : bundle);
      if (args[1] === fail) throw Error("mock failure");
      if (args[1] === "submit") return JSON.stringify({ status: fail === "invalid" ? "Invalid" : "Accepted" });
    });
    if (fail) await assert.rejects(result, /mock failure|Apple/);
    else await result;
    assert.deepEqual(calls, fail === "history" ? ["history"] : ["submit", "invalid"].includes(fail)
      ? ["history", "submit"] : ["history", "submit", "staple"]);
    assert.equal(fs.existsSync(archive), !!fail);
    assert.equal(fs.existsSync(path.dirname(archive)), !!fail);
  }
  for (const file of files)
    assert.equal(fs.readFileSync(path.join(release, file), "utf8"), "keep");
});

test("Mac preflight refuses missing or inaccessible Apple credentials without exposing diagnostics", () => {
  assert.throws(() => appleAccess(null), /Configure/);
  assert.throws(() => appleAccess([], () => { throw Error("private example"); }),
    e => /Apple notarization unavailable/.test(e.message) && !e.message.includes("private example"));
});

test("a failed Mac build cannot reuse a previous ZIP or promote a corrupt one", t => {
  const output = sandbox(t);
  const stage = path.join(output, "empty");
  fs.mkdirSync(stage);
  const version = require("../package.json").version;
  const name = `NamiCut-${version}-arm64-mac.zip`;
  fs.writeFileSync(path.join(output, name), "prior");
  assert.throws(() => promote(stage, output, "a".repeat(40)), /ENOENT/);
  const bytes = Buffer.from("corrupt");
  const sha512 = require("node:crypto").createHash("sha512").update(bytes).digest("base64");
  fs.writeFileSync(path.join(stage, name), bytes);
  fs.writeFileSync(path.join(stage, name + ".blockmap"), "stub");
  fs.writeFileSync(path.join(stage, "latest-mac.yml"), JSON.stringify({
    version, path: name, sha512, files: [{ url: name, sha512, size: bytes.length }],
  }));
  assert.throws(() => promote(stage, output, "a".repeat(40)), /ditto|archive/i);
  assert.equal(fs.readFileSync(path.join(output, name), "utf8"), "prior");
});

test("Mac browser recovery rejects an incorrect cache and download before replacement", async t => {
  const { bundle } = await import("../scripts/bundle-export-browser.mjs");
  const output = sandbox(t);
  const folder = path.join(output, "chrome-headless-shell-mac-arm64");
  fs.mkdirSync(folder);
  const file = path.join(folder, "chrome-headless-shell");
  fs.writeFileSync(file, "wrong bytes");
  await assert.rejects(bundle(output, () => file, async () => new Response("wrong zip")), /Unexpected export browser/);
  assert.equal(fs.readFileSync(file, "utf8"), "wrong bytes");
});

test("a failed Mac handoff restores all previous files and retains the new candidate", t => {
  const { moveMacFiles } = require("../scripts/pack-signed.cjs");
  const output = sandbox(t), stage = path.join(output, "stage");
  const files = ["mac-arm64", "update.zip", "update.zip.blockmap", "latest-mac.yml"];
  fs.mkdirSync(stage);
  for (const name of files) {
    fs.writeFileSync(path.join(stage, name), "new");
    fs.writeFileSync(path.join(output, name), "previous");
  }
  for (const name of [...files].reverse()) {
    const from = path.join(stage, name);
    assert.throws(() => moveMacFiles(stage, output, files, (a, b) => {
      if (a === from) throw Error("move failed");
      fs.renameSync(a, b);
    }), /move failed/);
    for (const file of files) {
      assert.equal(fs.readFileSync(path.join(stage, file), "utf8"), "new");
      assert.equal(fs.readFileSync(path.join(output, file), "utf8"), "previous");
    }
  }
});
