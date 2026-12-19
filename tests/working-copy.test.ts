import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, symlink, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { copyWorkingFile, LARGE_INPUT } from "../packages/export/working-copy";

const helper = path.resolve("native/clone-macos/bin/nami-clone");
test("a large native working copy stays independent and refuses existing files and symlinks",
  { skip: process.platform !== "darwin" || !existsSync(helper) }, async (t) => {
    const d = await mkdtemp(path.join(os.tmpdir(), "namicut-clone-"));
    t.after(() => rm(d, { recursive: true, force: true }));
    const source = path.join(d, "original clip"), dest = path.join(d, "snapshot");
    await writeFile(source, "original");
    await truncate(source, LARGE_INPUT);
    await copyWorkingFile(source, dest, LARGE_INPUT, true, helper);
    assert.notEqual((await stat(dest)).ino, (await stat(source)).ino);
    await writeFile(source, "changed");
    await assert.rejects(copyWorkingFile(source, dest, LARGE_INPUT, true, helper));
    assert.equal((await stat(dest)).size, LARGE_INPUT);
    await truncate(dest, 8);
    assert.equal(await readFile(dest, "utf8"), "original");
    await symlink(source, path.join(d, "alias"));
    await assert.rejects(copyWorkingFile(path.join(d, "alias"), path.join(d, "other"), LARGE_INPUT, true, helper));
    assert.equal(await readFile(source, "utf8"), "changed");
  });

test("small and cross-drive copies skip the helper; only unsupported clones fall back",
  { skip: process.platform !== "darwin" }, async (t) => {
    const d = await mkdtemp(path.join(os.tmpdir(), "namicut-copy-"));
    t.after(() => rm(d, { recursive: true, force: true }));
    const source = path.join(d, "source"), stub = path.join(d, "helper");
    await writeFile(source, "source data");
    await writeFile(stub, "#!/bin/sh\nexit 1\n", { mode: 0o700 });
    await copyWorkingFile(source, path.join(d, "small"), 11, true, stub);
    await copyWorkingFile(source, path.join(d, "different"), LARGE_INPUT, false, stub);
    const dest = path.join(d, "fallback");
    await assert.rejects(copyWorkingFile(source, dest, LARGE_INPUT, true, stub));
    assert.equal(existsSync(dest), false);
    await writeFile(stub, "#!/bin/sh\nexit 75\n");
    await copyWorkingFile(source, dest, LARGE_INPUT, true, stub);
    assert.equal(await readFile(dest, "utf8"), "source data");
    await assert.rejects(copyWorkingFile(source, dest, LARGE_INPUT, true, stub), { code: "EEXIST" });
  });
