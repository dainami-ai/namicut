import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { agentSkills } from "../packages/motion/agent-skills";
import { bundledSkills, connectRoot, listLibrary, updateRoot } from "../packages/motion/catalogue";
import { readLibraryInstruction, pinLibraryInstruction, readProjectContext } from "../packages/motion/library-instructions";
import { ProjectStore } from "../packages/project-core/store";

const builtin = bundledSkills(path.resolve("assets/skills"));
async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-skills-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, "workspace");
  await fs.mkdir(workspace);
  const store = new ProjectStore();
  await store.setWorkspace(workspace);
  await store.create("Demo");
  return { root, store, workspace };
}

test("skills: a clean workspace offers a readable cleanup skill without selecting or changing anything", async t => {
  const { store, workspace } = await fixture(t);
  const before = store.snapshot();
  const skills = await agentSkills(workspace, builtin);
  assert.deepEqual(skills.selected, []);
  const cleanup = skills.available.find(item => item.description.includes("dead air"))!;
  assert.equal(cleanup.source, "builtin");
  assert.equal(cleanup.collection, "NamiCut Essentials");
  assert.ok(!JSON.stringify(skills).includes("editor_first_cut"));
  const detail = await readLibraryInstruction(workspace, cleanup.id, builtin);
  assert.match(detail.text, /editor_first_cut/);
  assert.deepEqual(store.snapshot(), before);
});

test("skills: same names have distinct identities, project selections survive hidden and offline sources", async t => {
  const { root, workspace, store } = await fixture(t);
  const folder = path.join(root, "connected");
  const personal = path.join(folder, "First Cut");
  const community = path.join(folder, "download");
  await fs.mkdir(personal, { recursive: true });
  await fs.mkdir(community);
  await fs.writeFile(path.join(personal, "SKILL.md"), "Private direction");
  await fs.writeFile(path.join(community, "collection.json"), JSON.stringify({
    schema: "namicut.collection/1", id: "example", community: { archiveHash: "a".repeat(64) },
    items: [{ id: "cut", manifest: "cut.json", kind: "instruction", version: "1.0.0" }],
  }));
  await fs.writeFile(path.join(community, "cut.json"), JSON.stringify({
    schema: "namicut.instruction/1", id: "cut", name: "First Cut", version: "1.0.0", entry: "guide.md",
  }));
  await fs.writeFile(path.join(community, "guide.md"), "Downloaded text");
  const connected = await connectRoot(workspace, folder);
  const skills = await agentSkills(workspace, builtin);
  const same = skills.available.filter(item => item.name === "First Cut");
  assert.deepEqual(same.map(i => i.source).sort(), ["builtin", "community", "personal"]);
  assert.equal(new Set(same.map(i => i.id)).size, 3);
  assert.doesNotMatch(JSON.stringify(skills), /Private direction|Downloaded text|agent-skills-/);
  const id = same.find(item => item.source === "personal")!.id;
  const detail = await readLibraryInstruction(workspace, id);
  const pin = await pinLibraryInstruction(workspace, id, store.directory, detail.digest);
  const library = { instructions: [pin] };
  await updateRoot(workspace, connected.id, "hide");
  const hidden = await agentSkills(workspace, builtin, library);
  assert.equal(hidden.selected[0].digest, pin.ref.digest);
  assert.ok(hidden.available.length && hidden.available.every(i => i.source === "builtin"));
  await updateRoot(workspace, connected.id, "show");
  await fs.rename(folder, folder + "-moved");
  const offline = await agentSkills(workspace, builtin, library);
  assert.equal(offline.partial, true);
  assert.deepEqual(offline.selected, hidden.selected);
  assert.equal((await readProjectContext({ ...store.project!, library }, store.directory)).instructions[0].text, "Private direction");
  assert.deepEqual((await agentSkills(workspace, builtin)).selected, []);
});

test("skills: bound discovery and leave a search route for the rest", async t => {
  const { root, workspace } = await fixture(t);
  const folder = path.join(root, "many");
  for (let i = 0; i < 21; i++) {
    const sub = path.join(folder, "method-" + i);
    await fs.mkdir(sub, { recursive: true });
    await fs.writeFile(path.join(sub, "SKILL.md"), "Read me on demand");
  }
  await connectRoot(workspace, folder);
  const result = await agentSkills(workspace, builtin);
  assert.equal(result.partial, true);
  assert.ok(result.available.length <= 16);
  assert.equal(result.available[0].source, "builtin");
  assert.match(result.search!, /editor_library_list/);
  assert.equal((await listLibrary(workspace, { kind: "instruction" }, builtin)).total, 25);
});

test("skills: reference study and material sourcing are discoverable without assuming provider access", async t => {
  const { workspace } = await fixture(t);
  const skills = await agentSkills(workspace, builtin);
  const read = (name: string) => readLibraryInstruction(workspace, skills.available.find(s => s.name === name)!.id, builtin);
  const learn = await read("Learn from reference");
  assert.match(learn.text, /editor_reference/);
  const source = await read("Find missing material");
  assert.match(source.text, /editor_source_search/);
  assert.equal(source.checks.length, 3);
  assert.ok(source.checks.every(r => r.required === false && r.status === "unknown"));
});
