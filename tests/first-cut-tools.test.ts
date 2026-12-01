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
  assert.deepEqual(props.action?.enum, ["plan", "apply"]);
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
