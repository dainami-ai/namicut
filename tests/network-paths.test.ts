import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { approvedFile } from "../packages/project-core/asset-roots";
import { confined, refuseOtherServers } from "../packages/project-core/store";

test("a project can't make Windows sign in to another server", () => {
  const p = path.win32;
  const check = (file: string, ...roots: string[]) => refuseOtherServers(file, roots, p);
  for (const file of ["\\\\bad\\x\\a.mp4", "//bad/x/a.mp4", "\\\\?\\UNC\\bad\\x\\a.mp4", "\\\\.\\pipe\\x"]) {
    assert.throws(() => check(p.resolve("C:\\work\\video", file), "C:\\work\\video"), /outside/, file);
    assert.throws(() => check(p.resolve("\\\\nas\\films\\video", file), "\\\\nas\\films\\video"), /outside/, file);
  }
  check("C:\\work\\video\\media\\a.mp4", "C:\\work\\video");
  check("D:\\clips\\a.mp4", "C:\\work"); // a letter never names a new server; the folder check after this decides
  check("\\\\NAS\\films\\a.mp4", "C:\\work", "\\\\nas\\films\\clips");
});

test("both file checks refuse another server before touching it", { skip: process.platform !== "win32" }, async t => {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "network ")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = "\\\\namicut-test.invalid\\x\\a.mp4";
  await assert.rejects(confined(dir, file), /outside the selected workspace/);
  await assert.rejects(approvedFile([{ id: "workspace", name: "Workspace", path: dir }], file), /outside the selected workspace/);
});
