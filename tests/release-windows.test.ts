import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const { windowsFiles, checkWindowsFiles } = createRequire(path.resolve("package.json"))("./scripts/release-windows.cjs");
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

test("a Windows release always downloads a fresh copy of a passed build of the same commit", t => {
  const dir = path.join(temp(t), "windows-signed");
  let runs: object[] = [], downloads: string[] = [];
  let skipped = false;
  const gh = (args: string[]) => {
    if (args[0] === "api") {
      if (args[1].endsWith("/jobs")) {
        const jobs = ["package", "mac", "install", "return"].map(name => ({ name, conclusion: skipped && name === "install" ? "skipped" : "success" }));
        return { status: 0, stdout: JSON.stringify({ jobs }) };
      }
      assert.match(args[1], /private-desktop.yml.*branch=main&event=workflow_dispatch&head_sha=abc/);
      return { status: 0, stdout: JSON.stringify({ workflow_runs: runs }) };
    }
    assert.equal(args[1], "download");
    assert.equal(args[args.indexOf("--name") + 1], "private-windows-x64");
    downloads.push(args[2]);
    build(args[args.indexOf("--dir") + 1]);
    return { status: 0, stdout: "" };
  };
  const find = () => windowsFiles({ gh, repo: "o/r", head: "abc", version: "1.2.3", dir });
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
  assert.deepEqual(downloads, []);
  for (const override of [{ actor: { id: 5 } }, { triggering_actor: { id: 5 } }, { run_attempt: 2 },
    { head_repository: { id: 4 } }, { event: "pull_request" }, { head_branch: "other" }, { path: "other.yml" }]) {
    runs = [{ ...run(4, "abc", "success"), ...override }];
    assert.throws(find, /no Windows build/);
  }
  runs = [run(4, "abc", "success")];
  skipped = true;
  assert.throws(find, /unsuccessful/);
  assert.deepEqual(downloads, []);
  skipped = false;
  const previous = find();
  assert.equal(previous.run, "4");
  assert.ok(previous.files.every((file: string) => existsSync(file)));
  // Even an apparently valid local set can contain a file the CI never produced.
  writeFileSync(previous.files[1], "replaced map");
  const fresh = find();
  assert.deepEqual(downloads, ["4", "4"]);
  assert.notEqual(fresh.dir, previous.dir);
  assert.equal(readFileSync(fresh.files[1], "utf8"), "map");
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
