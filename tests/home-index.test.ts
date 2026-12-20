import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { previousHome, rememberHome } from "../apps/desktop/renderer/home-index";
import { ProjectStore } from "../packages/project-core/store";

test("Home restores only the last workspace's display fields and survives unavailable storage", () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let data = "";
  const storage = {
    getItem: () => data,
    setItem: (_: string, value: string) => { data = value; },
    removeItem: () => { data = ""; },
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  try {
    const row = { id: "A", name: "Video", updatedAt: "today", stage: "Ready", hasPreview: true, kind: "import" as const,
      stageSetBy: "user" as const, scheduledAt: "2026-12-22T09:00:00.000Z" };
    // A waiting send is live state, never a first-paint hint.
    rememberHome("/one", [{ ...row, directory: "/private", blocked: "busy", waiting: "r1,r2" },
      { ...row, id: "B", unavailable: "Missing" }]);
    assert.deepEqual(previousHome("/one"), [row]);
    assert.ok(!data.includes("/private"));
    assert.deepEqual(previousHome("/two"), []);
    rememberHome("/two", [row]);
    assert.deepEqual(previousHome("/one"), []);
    rememberHome("/two", [{ ...row, name: "a".repeat(600000) }]);
    assert.equal(data, "");
    data = "{";
    assert.deepEqual(previousHome("/two"), []);
    data = JSON.stringify({ workspace: "/two", rows: [{ ...row, id: "../bad" }] });
    assert.deepEqual(previousHome("/two"), []);
    storage.setItem = () => { throw Error("no storage"); };
    rememberHome("/one", [row]);
    assert.deepEqual(previousHome("/one"), []);
  } finally {
    if (prior) Object.defineProperty(globalThis, "localStorage", prior);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("startup defers listing and the live refresh picks up external changes across batches", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-home-"));
  try {
    const writer = new ProjectStore();
    await writer.setWorkspace(root);
    for (let i = 0; i < 6; i++) await writer.create("Home " + i);
    const reader = new ProjectStore();
    let calls = 0;
    const list = reader.list.bind(reader);
    reader.list = () => { calls++; return list(); };
    assert.deepEqual(await reader.setWorkspace(root, { deferListing: true }), []);
    assert.equal(calls, 0);
    assert.equal((await reader.list()).length, 6);
    const file = path.join(writer.directory, "project.nami.json");
    const manifest = JSON.parse(await readFile(file, "utf8"));
    await writeFile(file, JSON.stringify({ ...manifest, name: "External edit" }));
    assert.equal((await reader.list()).find(r => r.id === manifest.id)?.name, "External edit");
    await rm(writer.directory, { recursive: true });
    assert.ok(!(await reader.list()).some(r => r.id === manifest.id && !r.unavailable));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an immediate card click rechecks locations without reading each unchanged manifest twice", async (t) => {
  const fs = (await import("node:fs")).promises;
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-click-"));
  try {
    const writer = new ProjectStore();
    await writer.setWorkspace(root);
    const first = (await writer.create("First"))!;
    await writer.create("Second");
    const reader = new ProjectStore();
    await reader.setWorkspace(root, { deferListing: true });
    const reads = t.mock.method(fs, "readFile");
    await Promise.all([reader.list(), reader.directoryFor(first.id)]);
    const manifests = reads.mock.calls.filter(c => String(c.arguments[0]).endsWith("project.nami.json"));
    assert.equal(manifests.length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
