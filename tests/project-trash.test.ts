import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { ProjectStore } from "../packages/project-core/store";
import { savePage } from "../packages/project-core/project-home";
import { discoverLocations } from "../packages/project-core/project-locations";
import {
  isEmptyDraft,
  markDraft,
  noteTrashed,
  trashableFolder,
} from "../packages/project-core/project-trash";

async function workspace() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-trash-")));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  return { root, store };
}

test("an untouched project started from Home is an empty draft and stays out of the list", async () => {
  const { store } = await workspace();
  await store.create("Untitled video");
  await markDraft(store.directory);
  assert.equal(await isEmptyDraft(store.directory, store.project!), true);
  const rows = await store.list();
  assert.equal(rows.length, 1);
  assert.equal((rows[0] as any).draft, true);
});

test("renaming or adding anything makes a draft a real project for good", async () => {
  const { store } = await workspace();
  await store.create("Untitled video");
  await markDraft(store.directory);
  await store.commit({ type: "rename", name: "Launch video" } as any, store.project!.revision);
  assert.equal(await isEmptyDraft(store.directory, store.project!), false);
  // Renaming back does not turn it into a draft again: the mark is gone.
  await store.commit({ type: "rename", name: "Untitled video" } as any, store.project!.revision);
  assert.equal(await isEmptyDraft(store.directory, store.project!), false);

  const other = await workspace();
  await other.store.create("Untitled video");
  await markDraft(other.store.directory);
  await savePage(other.store.directory, { madeFor: [], blocks: [{ id: "b1", type: "text", text: "Hook idea", by: "user" }] }, 0);
  assert.equal(await isEmptyDraft(other.store.directory, other.store.project!), false);
});

test("projects without the draft mark (agent-made) are never treated as drafts", async () => {
  const { store } = await workspace();
  await store.create("Untitled video");
  assert.equal(await isEmptyDraft(store.directory, store.project!), false);
});

test("the Trash guard only accepts a project's own folder", async () => {
  const { root, store } = await workspace();
  await store.create("Untitled video");
  const id = store.project!.id;
  const own = store.directory;
  const locations = await discoverLocations(root);
  assert.equal(await trashableFolder(root, own, id, locations), own);
  for (const bad of [
    root,
    path.dirname(root),
    path.join(root, ".nami-editor"),
    path.join(root, "NamiCut Projects"),
    path.join(own, "media"),
  ])
    await assert.rejects(trashableFolder(root, bad, id, locations));
  await assert.rejects(trashableFolder(root, own, "another-project", locations));

  // A content folder that holds a project in a subfolder is refused too.
  const content = path.join(root, "Client work");
  await fs.mkdir(content);
  await store.create("Untitled video", content);
  const nested = store.project!.id;
  const all = await discoverLocations(root);
  await assert.rejects(trashableFolder(root, content, nested, all));
  assert.equal(await trashableFolder(root, store.directory, nested, all), store.directory);
});

test("a project moved to the Trash is hidden and shows again once put back", async () => {
  const { root, store } = await workspace();
  await store.create("Kept project");
  const id = store.project!.id;
  const dir = store.directory;
  const aside = path.join(root, "..", path.basename(dir) + "-aside");
  await noteTrashed(root, id, path.relative(root, dir));
  await fs.rename(dir, aside);
  const fresh = new ProjectStore();
  await fresh.setWorkspace(root);
  assert.equal((await fresh.list()).some((r) => r.id === id), false);
  await fs.rename(aside, dir);
  assert.equal((await fresh.list()).some((r) => r.id === id), true);
});

test("archive keeps the stage and unarchive puts it back", async () => {
  const { archiveChanges, unarchiveChanges, emptyDraft } = await import("../packages/project-core/home-types");
  const { saveDraft, readDraft } = await import("../packages/project-core/project-home");
  const { store } = await workspace();
  await store.create("Kept project");
  const dir = store.directory;
  let draft = await saveDraft(dir, { stage: "Editing" }, 0);
  draft = await saveDraft(dir, archiveChanges(draft), draft.version);
  assert.equal(draft.stage, "Archived");
  assert.equal(draft.archivedFrom, "Editing");
  // Archiving twice keeps the first stage.
  assert.deepEqual(archiveChanges(draft), {});
  draft = await saveDraft(dir, unarchiveChanges(await readDraft(dir)), draft.version);
  assert.equal(draft.stage, "Editing");
  assert.equal((await readDraft(dir)).archivedFrom, undefined);
  // Archived before this change (no saved stage): back to Planning.
  assert.equal(unarchiveChanges({ ...emptyDraft(), stage: "Archived" }).stage, "Planning");
});
