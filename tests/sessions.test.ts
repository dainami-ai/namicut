import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ProjectStore } from "../packages/project-core/store";

async function workspace() {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-sessions-"));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  return { root, store };
}
const onDisk = async (store: ProjectStore) =>
  JSON.parse(await readFile(path.join(store.directory, "project.nami.json"), "utf8"));

test("two projects at the same revision keep their own edits, files and undo history", async () => {
  const { root, store } = await workspace();
  try {
    const a = (await store.create("Video A"))!.id;
    const b = (await store.create("Video B"))!.id;
    assert.equal(store.displayedId, b);
    const va = store.view(a), vb = store.view(b);
    assert.equal(va.project!.revision, 0);
    assert.equal(vb.project!.revision, 0);
    await va.commit({ type: "rename", name: "A edited" }, 0);
    await vb.commit({ type: "rename", name: "B edited" }, 0);
    await va.history("undo", 1);
    assert.equal((await onDisk(va)).name, "Video A");
    assert.equal((await onDisk(vb)).name, "B edited");
    assert.equal(va.future.length, 1);
    assert.equal(vb.past.length, 1, "undo in A never touches B's history");
    // Showing A on screen keeps B's history; showing B again keeps A's.
    await store.open(a);
    assert.equal(store.project!.id, a);
    assert.equal(store.future.length, 1);
    await store.open(b);
    assert.equal(store.past.length, 1);
    assert.equal(store.project!.name, "B edited");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a bound view keeps targeting its project when the screen switches mid-edit", async () => {
  const { root, store } = await workspace();
  try {
    const a = (await store.create("A"))!.id;
    const b = (await store.create("B"))!.id;
    await store.open(a);
    const agent = store.view(b);
    const edit = agent.commit({ type: "rename", name: "Agent's B" }, 0);
    const switched = store.open(b).then(() => store.open(a));
    await Promise.all([edit, switched]);
    assert.equal(store.project!.id, a, "the screen stays where the user put it");
    assert.equal(store.project!.name, "A");
    assert.equal(agent.project!.name, "Agent's B");
    assert.equal((await onDisk(agent)).name, "Agent's B");
    // The plain store follows the screen, so a stale context from another project is refused.
    await assert.rejects(
      store.commit({ type: "rename", name: "wrong" }, 0, { projectId: b, directory: agent.directory }),
      /Project changed during the operation/,
    );
    assert.throws(() => store.view("missing-project"), /not open/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("hidden idle sessions are released, but never the shown or kept ones", async () => {
  const { root, store } = await workspace();
  try {
    const ids: string[] = [];
    for (let i = 0; i < 9; i++) ids.push((await store.create(`V${i}`))!.id);
    assert.ok(store.sessions.length <= 6);
    assert.equal(store.displayedId, ids[8]);
    store.keep = (s) => s.id === ids[0];
    await store.open(ids[0]);
    for (let i = 1; i < 8; i++) await store.open(ids[i]);
    assert.ok(store.sessions.some((s) => s.id === ids[0]), "kept session stays loaded");
    assert.ok(store.sessions.length <= 7);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a warm listing notices a replaced manifest and duplicate project IDs", async () => {
  const { store, root } = await workspace();
  const fs = await import("node:fs/promises");
  try {
    const project = (await store.create("First"))!;
    await store.list();
    const folder = path.join(root, "NamiCut Projects", "second");
    await fs.mkdir(folder);
    const extra = path.join(folder, "project.nami.json");
    await fs.writeFile(extra, JSON.stringify({ ...project, id: "another" }));
    await store.directoryFor("another");
    await fs.writeFile(extra + ".new", JSON.stringify(project));
    await fs.rename(extra + ".new", extra);
    await assert.rejects(store.directoryFor(project.id), /Duplicate project ID/);
    await fs.unlink(extra);
    await assert.rejects(store.directoryFor("another"), /not found/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
