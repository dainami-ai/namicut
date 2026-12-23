import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { agentSkills, editingGuidance } from "../packages/motion/agent-skills";
import { bundledSkills, connectRoot, listLibrary, updateRoot } from "../packages/motion/catalogue";
import { readLibraryInstruction, pinLibraryInstruction, readProjectContext } from "../packages/motion/library-instructions";
import { ProjectStore } from "../packages/project-core/store";
import { PROJECT_METHODS, TOOL_METHODS, TOOLS, WRITE_METHODS } from "../packages/mcp/tools";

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
  assert.equal((await listLibrary(workspace, { kind: "instruction" }, builtin)).total, 30);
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

test("editing phases load only the requested built-in instructions without selecting or running them", async t => {
  const { root, workspace, store } = await fixture(t);
  const before = store.snapshot();
  const method = TOOL_METHODS.editor_project_context;
  assert.ok(PROJECT_METHODS.has(method) && !WRITE_METHODS.has(method));
  const schema = TOOLS.find(tool => tool.name === "editor_project_context")!.inputSchema;
  assert.deepEqual(schema.required, ["projectId"]);
  const phases = { plan: ["story-direction"], source: ["source-material"], design: ["graphic-design", "screen-framing", "motion-sound"], review: ["quality-review"] };
  assert.deepEqual(schema.properties.editing.enum, Object.keys(phases));

  // A connected collection can use the same local names and item IDs.
  const other = path.join(root, "other");
  await fs.mkdir(other);
  await fs.writeFile(path.join(other, "collection.json"), JSON.stringify({
    schema: "namicut.collection/1", id: "namicut-editing", community: { archiveHash: "a".repeat(64) },
    items: [{ id: "story-direction", manifest: "item.json", kind: "instruction", version: "2.0.0" }],
  }));
  await fs.writeFile(path.join(other, "item.json"), JSON.stringify({
    schema: "namicut.instruction/1", id: "story-direction", name: "Story direction", version: "2.0.0", entry: "guide.md",
  }));
  await fs.writeFile(path.join(other, "guide.md"), "Unselected instruction");
  await connectRoot(workspace, other);
  const directory = await agentSkills(workspace, builtin);
  assert.equal(directory.available.filter(s => s.name === "Story direction").length, 2);
  for (const [phase, expected] of Object.entries(phases)) {
    const result = await editingGuidance(workspace, builtin, { }, phase);
    assert.deepEqual(result.skills.map(s => s.itemId), expected);
    for (const skill of result.skills) {
      assert.equal(skill.source, "builtin");
      assert.ok(directory.available.some(s => s.source === "builtin" && s.id === skill.id));
      const direct = await readLibraryInstruction(workspace, skill.id, builtin);
      assert.equal(skill.digest, direct.digest);
      assert.equal(skill.text, direct.text);
      assert.deepEqual(skill.checks, direct.checks);
    }
    assert.doesNotMatch(JSON.stringify(result), /Unselected instruction|agent-skills-/);
  }
  for (const bad of ["__proto__", "first-cut", "plan/../review", ["design"], null])
    await assert.rejects(editingGuidance(workspace, builtin, undefined, bad), /Choose plan/);
  assert.deepEqual(store.snapshot(), before);
});

test("editing uses the verified project copy in place of a changed built-in guide", async t => {
  const { root, workspace, store } = await fixture(t);
  const folder = path.join(root, "bundled");
  await fs.cp(builtin.path, folder, { recursive: true });
  const bundle = bundledSkills(await fs.realpath(folder));
  const id = "builtin:namicut-editing:quality-review";
  const pin = await pinLibraryInstruction(workspace, id, store.directory, undefined, bundle);
  const library = { instructions: [pin] };
  const saved = await readProjectContext({ ...store.project!, library }, store.directory);
  await fs.writeFile(path.join(folder, "quality-review/SKILL.md"), "Future version");
  const context = await editingGuidance(workspace, bundle, library, "review");
  assert.deepEqual(context.skills, [{ source: "selected", itemId: pin.ref.itemId, digest: pin.ref.digest, version: pin.ref.version }]);
  assert.equal(context.skills[0].digest, saved.instructions[0].pin.ref.digest);
  assert.doesNotMatch(saved.instructions[0].text, /Future version/);
  const fresh = await editingGuidance(workspace, bundle, undefined, "review");
  assert.equal(fresh.skills[0].text, "Future version");
});

test("task searches suggest scoped skills without changing the project or resolving ties", async t => {
  const { store, workspace } = await fixture(t);
  const before = store.snapshot();
  const find = (query: string, options = {}) => listLibrary(workspace, { query, ...options }, builtin);
  for (const query of ["remove repeated words", "trim long pauses", "Cut silences. Keep the intro.", "fix my false starts"]) {
    assert.deepEqual((await find(query)).items.map(i => i.name), ["First Cut"]);
  }
  for (const query of ["don't cut pauses", "no music please", "leave the pauses alone", "check the newsletter", "zooming slowly", "use the selected style. No upgrade."]) {
    assert.equal((await find(query)).total, 0);
  }
  assert.deepEqual((await find("please save my style")).items.map(i => i.name), ["Pack author"]);
  assert.equal((await find("remove pauses", { kind: "graphic" })).total, 0);
  assert.equal((await find("remove pauses", { styleId: "other" })).total, 0);
  assert.equal((await find("remove pauses", { collectionId: "other" })).total, 0);
  const page = await find("find a screen recording", { kind: "instruction", limit: 1 });
  assert.equal(page.total, 2);
  assert.equal(page.nextCursor, 1);
  const last = await find("find a screen recording", { cursor: page.nextCursor, limit: 1 });
  assert.notEqual(page.items[0].id, last.items[0].id);
  assert.equal(last.nextCursor, undefined);
  assert.deepEqual(store.snapshot(), before);
});

test("a literal library match takes precedence over task suggestions", async t => {
  const { root, workspace } = await fixture(t);
  const folder = path.join(root, "connected");
  const personal = path.join(folder, "Remove pauses");
  await fs.mkdir(personal, { recursive: true });
  await fs.writeFile(path.join(personal, "SKILL.md"), "Private direction");
  await connectRoot(workspace, folder);
  const found = await listLibrary(workspace, { query: "remove pauses", kind: "instruction" }, builtin);
  assert.deepEqual(found.items.map(i => i.name), ["Remove pauses"]);
});

test("saved library IDs are filtered before pagination and never expand a folder grant", async t => {
  const { workspace } = await fixture(t);
  const items = (await listLibrary(workspace,{},builtin)).items;
  const itemIds = ["missing", items[2].id, items[4].id];
  const first = await listLibrary(workspace,{itemIds,limit:1},builtin);
  assert.equal(first.total,2);
  assert.equal(first.items[0].id,items[2].id);
  assert.equal((await listLibrary(workspace,{itemIds,cursor:first.nextCursor},builtin)).items[0].id,items[4].id);
  assert.equal((await listLibrary(workspace,{itemIds:[]},builtin)).total,0);
});

test("audio and other assets stay separate within a style and hidden sources disappear", async t => {
  const { workspace, root } = await fixture(t);
  const folder = path.join(root,"media");
  await fs.mkdir(folder);
  const entry = {id:"tour",version:"1.0.0"};
  await fs.writeFile(path.join(folder,"collection.json"),JSON.stringify({
    schema:"namicut.collection/1", id:"tour", items:[{...entry,kind:"style",manifest:"style.json"}],
  }));
  await fs.writeFile(path.join(folder,"style.json"),JSON.stringify({
    schema:"namicut.style/1", ...entry, materials:[{path:"Intro.WAV"},{path:"Logo.png"},{path:"Outro.mp3"}],
  }));
  const connected = await connectRoot(workspace,folder);
  const styleId = (await listLibrary(workspace,{kind:"style"})).items[0].id;
  const sounds = await listLibrary(workspace,{styleId,audio:true});
  assert.deepEqual(sounds.items.map(i=>i.name),["Intro.WAV","Outro.mp3"]);
  assert.deepEqual((await listLibrary(workspace,{styleId,audio:false})).items.map(i=>i.name),["Logo.png"]);
  await updateRoot(workspace,connected.id,"hide");
  assert.equal((await listLibrary(workspace,{itemIds:sounds.items.map(i=>i.id)})).total,0);
});

test("a first-time request can find the built-in style skills by task", async t => {
  const {workspace} = await fixture(t);
  for (const [query,expected] of [
    ["create a style", "pack-author"], ["make a private style from this reference", "pack-author"],
    ["learn from this video", "learn-reference"],
  ]) {
    const result = await listLibrary(workspace, {kind:"instruction",query}, builtin);
    assert.ok(result.items.some(i=>i.itemId===expected), query);
  }
});

test("styles can be found by the work their linked components do, with filters and no unlinked text", async t => {
  const {root,workspace,store} = await fixture(t);
  const before = store.snapshot();
  const folder = path.join(root,"collection");
  await fs.mkdir(folder);
  const entries = [
    {kind:"style",id:"guide",name:"Iris",graphics:["walk"]},
    {kind:"style",id:"other",name:"Evening",graphics:["intro"]},
    {kind:"graphic",id:"intro",name:"Title",width:720,height:1280},
    {kind:"graphic",id:"walk",name:"Signup flow",description:"Show a dashboard on a screen recording",width:1280,height:720},
    {kind:"scene",id:"extra",name:"Hidden sequence"},
  ].map(i=>({...i,version:"1.0.0",manifest:i.id+".json"}));
  await fs.writeFile(path.join(folder,"collection.json"),JSON.stringify({schema:"namicut.collection/1",id:"looks",items:entries}));
  for(const i of entries)
    await fs.writeFile(path.join(folder,i.manifest), JSON.stringify({...i,schema:"namicut."+i.kind+"/1"}));
  const connection=await connectRoot(workspace,folder);
  const find = async (query:string,aspect?:string) =>
    (await listLibrary(workspace,{kind:"style",query,aspect})).items.map(i=>i.name);
  assert.deepEqual((await listLibrary(workspace,{query:"Signup flow"})).items.map(i=>i.kind),["graphic"]);
  assert.deepEqual(await find("product walkthrough"),["Iris"]);
  assert.deepEqual(await find("show me styles for a product walkthrough"),["Iris"]);
  assert.deepEqual(await find("screen recording","portrait"),[]);
  assert.deepEqual(await find("signup","landscape"),["Iris"]);
  assert.deepEqual(await find("vertical"),["Evening"]);
  assert.deepEqual(await find("hidden sequence"),[]);
  await updateRoot(workspace,connection.id,"hide");
  assert.deepEqual(await find("product walkthrough"),[]);
  assert.deepEqual(store.snapshot(),before);
});
