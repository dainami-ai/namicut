import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import os from "node:os";
import { mkdtempSync, rmSync } from "node:fs";

const { deliver, github } = createRequire(path.resolve("package.json"))("./scripts/release-draft.cjs");

function fixture(t: { after(run: () => void): void }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "release-draft-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = ["app.zip", "app.zip.blockmap", "latest-mac.yml", "setup.exe", "setup.exe.blockmap", "latest.yml"];
  const assets = files.map((name, i) => ({ name, size: i+1, digest: "sha256:" + String(i).repeat(64) }));
  const plan = { tag: "v1.2.3", owner: 1, title: "Title", body: "Notes", head: "a".repeat(40), assets };
  const receipt = path.join(dir, "preview.json");
  const row = { id: 42, tag_name: plan.tag, author: { id: plan.owner }, target_commitish: plan.head,
    name: plan.title, body: plan.body, assets: [] as Array<typeof assets[number] & {state:string}>,
    draft: true, prerelease: false };
  const calls = { creates: 0, writes: [] as string[], publishes: 0, guards: 0, attempts: 0 };
  const fault = { replaceOnUpload: false, before: "", after: "", lostPatch: false, changed: false, http500: 0, lostUpload: false };
  // Exercise the CLI adapter without running the CLI, accessing a repository or reading a token.
  const remote = github((args: string[], options?: {input:string}) => {
    const ok = (data: unknown) => ({ status: 0, stdout: JSON.stringify(data) });
    if (args[0] === "release" || args[1].startsWith("https://uploads.github.com/")) {
      // The original draft disappears after the last read. A public replacement
      // has the same tag. A tag lookup here would write to that replacement.
      if (fault.replaceOnUpload) {
        row.id = 99;
        row.draft = false;
        if (args[0] === "release" || args[1].includes("/releases/99/")) calls.writes.push("replacement");
        else assert.match(args[1], /\/releases\/42\/assets[?]name=/);
        return { status: 1, stderr: "HTTP 404" };
      }
      assert.equal(args[0], "api");
      assert(args.includes("--input"));
      const name = args[args.indexOf("--input") + 1];
      assert.equal(args[1], "https://uploads.github.com/repos/o/r/releases/42/assets?name=" + encodeURIComponent(name));
      assert.equal(args[args.indexOf("-X") + 1], "POST");
      assert(args.includes("Content-Type: application/octet-stream"));
      calls.attempts++;
      if (fault.http500 > 0) { fault.http500--; return { status: 1, stderr: "HTTP 500" }; }
      if (fault.before === name) throw Error("interrupted");
      assert(!calls.writes.includes(name));
      assert.equal(row.draft, true);
      calls.writes.push(name);
      row.assets.push({ ...assets.find(a => a.name === name)!, state: "uploaded" });
      if (fault.after === name) throw Error("interrupted");
      return fault.lostUpload ? { status: 1, stderr: "HTTP 500" } : ok({});
    }
    if (args.includes("POST")) {
      assert.equal(JSON.parse(options!.input).draft, true);
      calls.creates++;
      return ok(row);
    }
    if (args.includes("PATCH")) {
      calls.publishes++;
      assert.equal(row.assets.length, assets.length);
      assert.equal(args[1], "repos/o/r/releases/42");
      row.draft = false;
      if (fault.lostPatch) throw Error("interrupted");
      return ok(row);
    }
    if (args.includes("--paginate")) return ok([[], calls.creates ? [row] : []]);
    if (args[1].includes("matching-refs")) return ok(row.draft ? [] :
      [{ ref: "refs/tags/" + plan.tag, object: { type: "commit", sha: plan.head } }]);
    assert.equal(args[1], "repos/o/r/releases/42");
    return ok(row);
  }, "o/r", plan.tag);
  const run = (publish = true) => deliver({ plan, receipt, files, publish, remote, recheck() {
    if (++calls.guards === 2 && fault.changed) throw Error("main changed");
  } });
  return { plan, files, row, remote, calls, fault, run };
}

test("replacing a verified draft under the same tag cannot redirect an upload", t => {
  const { run, calls, fault } = fixture(t);
  run(false);
  fault.replaceOnUpload = true;
  assert.throws(() => run(), /identity/);
  assert.deepEqual(calls.writes, []);
  assert.equal(calls.publishes, 0);
});

test("release preview and restart at every transfer preserve exactly one draft and upload per asset", t => {
  for (const point of ["before", "after"] as const) for (let i = 0; i < 6; i++) {
    const { run, calls, files, fault } = fixture(t);
    assert.throws(() => run(), /preview/);
    assert.equal(run(false), "preview");
    assert.equal(calls.creates + calls.attempts + calls.publishes, 0);
    fault[point] = files[i];
    assert.throws(() => run(), /interrupted/);
    fault[point] = "";
    assert.equal(run(false), "preview");
    assert.equal(run(), "published");
    assert.equal(run(), "verified");
    assert.deepEqual(calls.writes, files);
    assert.equal(calls.creates, 1);
    assert.equal(calls.publishes, 1);
  }
});

test("bounded HTTP retries, lost publication response and final guard", t => {
  const { run, calls, fault } = fixture(t);
  run(false);
  fault.http500 = 2;
  assert.throws(() => run(), /Upload incomplete/);
  assert.equal(calls.attempts, 2);
  fault.http500 = 1;
  fault.lostPatch = true;
  assert.throws(() => run(), /interrupted/);
  assert.equal(run(), "verified");
  assert.equal(calls.publishes, 1);
  const lost = fixture(t);
  lost.run(false);
  lost.fault.lostUpload = true;
  assert.equal(lost.run(), "published");
  assert.equal(lost.calls.attempts, 6);
  const changed = fixture(t);
  changed.run(false);
  changed.fault.changed = true;
  assert.throws(() => changed.run(), /main changed/);
  assert.equal(changed.calls.publishes, 0);
});

test("unowned releases, tags, changed inputs, partial assets and identity mismatches stop publication", t => {
  const a = fixture(t);
  a.run(false);
  a.calls.creates++;
  assert.throws(() => a.run(), /Unknown draft/);
  const b = fixture(t);
  b.remote.tag = () => b.plan.head;
  assert.throws(() => b.run(false), /Tag already/);
  const c = fixture(t);
  c.run(false);
  c.plan.body += "changed";
  assert.throws(() => c.run(), /changed release preview/);
  for (const change of [{ author: {id: 2} }, { target_commitish: "bad" }, { prerelease: true },
    { name: "wrong" }, { body: "changed" }, { id: 99 }, { tag_name: "other" }]) {
    const f = fixture(t);
    f.run(false);
    f.fault.before = f.files[1];
    assert.throws(() => f.run(), /interrupted/);
    Object.assign(f.row, change);
    assert.throws(() => f.run());
    assert.equal(f.calls.attempts, 2);
  }
  for (const change of [{ name: "other" }, { size: 0 }, { state: "starter" }, { digest: "wrong" }, null]) {
    const f = fixture(t);
    f.run(false);
    f.fault.before = f.files[1];
    assert.throws(() => f.run(), /interrupted/);
    if (change) Object.assign(f.row.assets[0], change);
    else f.row.assets.push(f.row.assets[0]);
    assert.throws(() => f.run(), /conflicting/);
    assert.equal(f.calls.publishes, 0);
  }
});
