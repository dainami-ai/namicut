import { ProjectStore } from "../packages/project-core/store";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { bundledSkills, listLibrary, libraryRoots, readLibraryFile } from "../packages/motion/catalogue";
import { readLibraryInstruction, pinLibraryInstruction } from "../packages/motion/library-instructions";
import test from "node:test";
import assert from "node:assert/strict";
import { TOOLS, TOOL_METHODS, PROJECT_METHODS, WRITE_METHODS } from "../packages/mcp/tools";
import { AGENT_GUIDE } from "../packages/mcp/guide";

test("first cut tools: editor_first_cut is registered with plan/apply schema and edit lock", () => {
  assert.equal(TOOL_METHODS.editor_first_cut, "firstCut");
  assert.ok(PROJECT_METHODS.has("firstCut"), "firstCut must target a project");
  assert.ok(WRITE_METHODS.has("firstCut"), "firstCut must coordinate with the project edit lock");

  const tool = TOOLS.find((t) => t.name === "editor_first_cut");
  assert.ok(tool, "editor_first_cut must be in TOOLS");
  const props = tool.inputSchema.properties as Record<string, any>;
  assert.ok(props.projectId, "editor_first_cut accepts projectId");
  assert.ok(props.summary, "editor_first_cut accepts summary");
  assert.deepEqual(props.action?.enum, ["prepare", "status", "plan", "apply"]);
  assert.ok(props.revision, "editor_first_cut accepts revision for apply");
  assert.ok(props.options, "editor_first_cut accepts options for soft-default overrides");
  assert.ok(props.writeReport, "editor_first_cut accepts writeReport");
  assert.match(tool.description, /measured/i);
  assert.match(tool.description, /soft/i);
  assert.match(tool.description, /review/i);
});

test("first cut guide: documents editorial defaults, measured silence and review stop", () => {
  assert.match(AGENT_GUIDE, /## First cut/);
  assert.match(AGENT_GUIDE, /editor_first_cut/);
  assert.match(AGENT_GUIDE, /clean/i);
  assert.match(AGENT_GUIDE, /soft/i);
  assert.match(AGENT_GUIDE, /glued/i);
  assert.match(AGENT_GUIDE, /default/i);
  assert.match(AGENT_GUIDE, /override/i);
  assert.match(AGENT_GUIDE, /No effects|before adding effects|review/i);
  assert.match(AGENT_GUIDE, /Page notes|no fixed percentage/i);
});

test("First Cut is discoverable and pinnable without registering a writable folder", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "first-cut-skill-"));
  try {
    const store = new ProjectStore();
    await store.setWorkspace(workspace);
    await store.create("Fresh project");
    const builtin = bundledSkills(path.resolve("assets/skills"));
    const list = await listLibrary(workspace, { kind: "instruction", query: "First Cut" }, builtin);
    assert.equal(list.items.length, 1);
    const item = list.items[0];
    const skill = await readLibraryInstruction(workspace, item.id, builtin);
    assert.match(skill.text, /editor_first_cut/);
    assert.match(skill.text, /prepare/);
    assert.match(skill.text, /preserve/);
    await readLibraryFile(workspace, builtin.id, item.path, builtin);
    await assert.rejects(readLibraryFile(workspace, builtin.id, "../package.json", builtin));
    const pin = await pinLibraryInstruction(workspace, item.id, store.directory, skill.digest, builtin);
    assert.equal(pin.ref.digest, skill.digest);
    assert.deepEqual(await libraryRoots(workspace), []);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
