import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const load = createRequire(path.resolve("package.json"));
const AdmZip = load("adm-zip");
const { windowsFiles, checkWindowsFiles, hashFiles } = load("./scripts/release-windows.cjs");
const setup = "NamiCut-1.2.3-windows-x64-setup.exe";

function program(signed = true) {
  const bytes = Buffer.alloc(1024);
  bytes.writeUInt32LE(0x80, 0x3c);
  bytes.write("PE\0\0", 0x80, "latin1");
  bytes.writeUInt16LE(0x10b, 0x80 + 24);
  if (signed) { bytes.writeUInt32LE(900, 0x80 + 24 + 96 + 32); bytes.writeUInt32LE(100, 0x80 + 24 + 96 + 36); }
  return bytes;
}
function build(dir: string, { signed = true, version = "1.2.3", changed = false, without = "" } = {}) {
  mkdirSync(dir, { recursive: true });
  const bytes = program(signed), sha = createHash("sha512").update(bytes).digest("base64");
  if (changed) bytes[1000] = 1;
  const files: Record<string, string | Buffer> = { [setup]: bytes, [`${setup}.blockmap`]: "map",
    "latest.yml": `version: ${version}\nfiles:\n  - url: ${setup}\n    sha512: ${sha}\n    size: 1024\npath: ${setup}\nsha512: ${sha}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n` };
  for (const [name, data] of Object.entries(files)) if (name !== without) writeFileSync(path.join(dir, name), data);
}
function temp(t: { after(run: () => void): void }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "nami-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a Windows release needs the right version, an unchanged signed installer and every file", t => {
  const dir = temp(t);
  const check = (name: string, options = {}) => { build(path.join(dir, name), options); return () => checkWindowsFiles(path.join(dir, name), "1.2.3"); };
  assert.deepEqual(check("good")().map((file: string) => path.basename(file)), [setup, `${setup}.blockmap`, "latest.yml"]);
  assert.throws(check("test-copy", { version: "99.0.0" }), /for version 99\.0\.0/);
  assert.throws(check("changed", { changed: true }), /does not match latest\.yml/);
  assert.throws(check("unsigned", { signed: false }), /is not signed/);
  for (const without of [setup, `${setup}.blockmap`, "latest.yml"]) assert.throws(check(`no-${without}`, { without }), /has no/);
});

test("a Windows release checks the same signed GitHub archive at preview and publication", t => {
  const dir = path.join(temp(t), "windows-signed");
  let runs: object[] = [], downloads = 0;
  let skipped = false, signed = true, upgraded = true;
  const source = temp(t);
  build(source);
  const zip = new AdmZip();
  zip.addLocalFolder(source);
  let archive = zip.toBuffer();
  const sha = () => "sha256:" + createHash("sha256").update(archive).digest("hex");
  const artifact = {
    id: 111, name: "private-windows-x64", digest: sha(), expired: false, expires_at: "2100-01-01T00:00:00Z",
    workflow_run: { id: 4, repository_id: 1488683800, head_sha: "abc" },
  };
  const gh = (args: string[], options?: { stdio: [string, number, string] }) => {
    assert.equal(args[0], "api");
    if (args[1].endsWith("/jobs")) {
      const jobs = ["package", "mac", "install", "return", "upgrade"].map(name => ({
        name, head_sha: "abc", run_id: 4, conclusion: skipped && name === "install" ? "skipped" : "success",
        steps: name === "upgrade" ? [{ name: "Test previous public release upgrading to this candidate",
          conclusion: upgraded ? "success" : "skipped" }] : [{ name: "Check every program is signed by us", conclusion: signed ? "success" : "failure" }],
      }));
      return { status: 0, stdout: JSON.stringify({ jobs, total_count: jobs.length }) };
    }
    if (args[1].endsWith("/artifacts")) {
      return { status: 0, stdout: JSON.stringify({ total_count: 1, artifacts: [artifact] }) };
    }
    if (args[1].endsWith("/zip")) {
      assert.ok(args[1].endsWith("/artifacts/111/zip"));
      downloads++;
      writeSync(options!.stdio[1], archive);
      return { status: 0 };
    }
    assert.match(args[1], /private-desktop.yml.*branch=main&event=workflow_dispatch&head_sha=abc/);
    return { status: 0, stdout: JSON.stringify({ workflow_runs: runs, total_count: runs.length }) };
  };
  const find = (publish = false, preview = "approved notes") =>
    windowsFiles({ gh, repo: "o/r", head: "abc", version: "1.2.3", dir, publish, preview });
  const run = (id: number, head_sha: string, conclusion: string, status = "completed") => ({
    id, head_sha, conclusion, status, head_branch: "main", head_repository: { id: 1488683800 }, event: "workflow_dispatch",
    path: ".github/workflows/private-desktop.yml", actor: { id: 167511299 }, triggering_actor: { id: 167511299 }, run_attempt: 1,
  });
  assert.throws(find, /there is no Windows build for this commit.*gh workflow run/);
  runs = [run(1, "other", "success")];
  assert.throws(find, /there is no Windows build/);
  runs = [run(2, "abc", "failure")];
  assert.throws(find, /failed/);
  runs = [run(3, "abc", "", "in_progress"), run(2, "abc", "failure")];
  assert.throws(find, /still running/);
  assert.equal(downloads, 0);
  for (const override of [{ actor: { id: 5 } }, { triggering_actor: { id: 5 } }, { run_attempt: 2 },
    { head_repository: { id: 4 } }, { event: "pull_request" }, { head_branch: "other" }, { path: "other.yml" }]) {
    runs = [{ ...run(4, "abc", "success"), ...override }];
    assert.throws(find, /no Windows build/);
  }
  for (const status of ["completed", "in_progress"]) {
    runs = [run(4, "abc", "success"), { ...run(5, "abc", "failure", status), run_attempt: 2 }];
    assert.throws(find, /no Windows build/);
    assert.equal(downloads, 0);
  }
  runs = [run(4, "abc", "success"), run(5, "abc", "failure")];
  assert.throws(find, /failed/);
  runs = [run(4, "abc", "success")];
  skipped = true;
  assert.throws(find, /unsuccessful/);
  assert.equal(downloads, 0);
  skipped = false;
  upgraded = false;
  assert.throws(find, /upgrade verification/);
  upgraded = true;
  signed = false;
  assert.throws(find, /signer verification/);
  signed = true;
  assert.throws(() => find(true), /preview first/);
  const previous = find();
  assert.equal(previous.run, "4");
  assert.ok(previous.files.every((file: string) => existsSync(file)));
  const publication = find(true);
  assert.equal(downloads, 1);
  assert.notEqual(previous.dir, publication.dir);
  assert.deepEqual(previous.hashes, publication.hashes);
  assert.equal(readFileSync(publication.files[1], "utf8"), "map");
  writeFileSync(publication.files[1], "replaced map");
  assert.notDeepEqual(hashFiles(publication.files), publication.hashes);
  assert.deepEqual(find(true).hashes, previous.hashes);
  assert.equal(downloads, 1);

  find();
  assert.throws(() => find(true, "changed notes"), /changed since preview/);
  find();
  signed = false;
  assert.throws(() => find(true), /signer verification/);
  signed = true;
  find();
  artifact.expires_at = "2000-01-01T00:00:00Z";
  assert.throws(() => find(true), /expired/);
  artifact.expires_at = "2100-01-01T00:00:00Z";
  find();
  artifact.workflow_run.head_sha = "other";
  assert.throws(() => find(true), /unverified/);
  artifact.workflow_run.head_sha = "abc";
  find();
  artifact.id++;
  assert.throws(() => find(true), /changed since preview/);
  artifact.id--;
  find();
  writeFileSync(path.join(dir, "preview-1.2.3.zip"), "changed");
  assert.throws(() => find(true), /GitHub digest/);
  assert.throws(() => find(true), /GitHub digest/);
  find();
  const beforePublish = downloads;
  find();
  find(true);
  assert.equal(downloads, beforePublish);

  zip.updateFile(setup + ".blockmap", Buffer.from("changed zip"));
  archive = zip.toBuffer();
  rmSync(path.join(dir, "preview-1.2.3.zip"));
  assert.throws(find, /GitHub digest/);
  zip.addFile("extra", Buffer.from("unexpected"));
  archive = zip.toBuffer();
  artifact.digest = sha();
  assert.throws(find, /archive contents/);
  zip.deleteFile("latest.yml");
  archive = zip.toBuffer();
  artifact.digest = sha();
  assert.throws(find, /archive entry/);
  zip.deleteFile("extra");
  zip.addFile("latest.yml", Buffer.from("link"));
  zip.getEntry("latest.yml").attr = (0o120777 << 16) >>> 0; // Unix symlink.
  archive = zip.toBuffer();
  artifact.digest = sha();
  assert.throws(find, /archive entry/);
});

test("release validation checks the updater's files entry even if the legacy checksum matches", t => {
  const dir = temp(t);
  build(dir);
  const file = path.join(dir, "latest.yml"), original = readFileSync(file, "utf8");
  for (const changed of [original.replace("url: ", "url: https://example.org/"), original.replace("sha512: ", "sha512: bad"), original.replace("size: 1024", "size: 0")]) {
    writeFileSync(file, changed);
    assert.throws(() => checkWindowsFiles(dir, "1.2.3"), /does not/);
  }
});
