const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { withScratch } = require("../scripts/scratch.cjs");
const { notarizeBundle } = require("../scripts/pack-signed.cjs");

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
  for (const fail of ["submit", "staple", null]) {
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
      assert.equal(args[2], args[1] === "submit" ? archive : bundle);
      if (args[1] === fail) throw Error("mock failure");
    });
    if (fail) await assert.rejects(result, /mock failure/);
    else await result;
    assert.deepEqual(calls, fail === "submit" ? ["submit"] : ["submit", "staple"]);
    assert.equal(fs.existsSync(archive), !!fail);
    assert.equal(fs.existsSync(path.dirname(archive)), !!fail);
  }
  for (const file of files)
    assert.equal(fs.readFileSync(path.join(release, file), "utf8"), "keep");
});
