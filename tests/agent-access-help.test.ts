import test from "node:test";
import assert from "node:assert/strict";
import { AgentSessions } from "../apps/desktop/agent-sessions";
import { accessSummary, explainAccess, sessionTools } from "../apps/desktop/agent-access-help";
import { failure, refusal, ToolFailure } from "../packages/mcp/failures";
import { authorizeTool, type AgentGrant } from "../packages/mcp/permissions";
import { advertisedCommands, pairedExample } from "../packages/mcp/paired";
import { resolvedAccess, type ToolAccess } from "../packages/mcp/roles";

const row: ToolAccess = { projects: "workspace", role: "full", library: true, folder: "PRIVATE",
  rules: [{id:"one",role:"viewer"}, {id:"two",role:"editor"}, {id:"three",role:"none"}] };

test("session list, role summary and access guidance agree with project exceptions", () => {
  for (const pin of ["one","two","four"]) {
    const tools = sessionTools(row, pin);
    const access = accessSummary(row, resolvedAccess(row,pin).role);
    assert.equal(access.canEdit, pin !== "one");
    assert.equal(access.localDraft, pin === "four");
    assert.equal(access.library, pin === "four");
    assert.equal(access.sourceFolder, pin === "four");
    assert.ok(!JSON.stringify(access).includes("PRIVATE"));
    assert.ok(tools.some(t => t.name === "editor_create"));
    for (const tool of tools) {
      const args = pairedExample(tool.name);
      if ("projectId" in args) args.projectId = pin;
      assert.doesNotThrow(() => explainAccess(row, pin, tool.name, args), tool.name);
    }
    if (pin === "one") assert.deepEqual(tools.find(t => t.name === "editor_history")?.inputSchema.properties.action.enum, ["status"]);
  }
  assert.throws(() => explainAccess(row,undefined,"editor_state",{}), /No video selected/);
  assert.throws(() => explainAccess(row,"one","editor_state",{projectId:"two"}), /editor_open/);
  assert.throws(() => explainAccess(row,"two","editor_edit",{command:{type:"effectAdd"}}), /requires Editor/);
  const denied = (id: string) => {
    try { explainAccess({...row,projects:[]},undefined,"editor_open",{id}); } catch(e) { return failure(refusal(failure(e))); }
    assert.fail();
  };
  assert.deepEqual(denied("unknown"),denied("three"));
  assert.match(denied("three").recovery,/editor_request_access/);
});

test("advertised edit command names match role and batch authorization", () => {
  for (const role of ["editor","full"] as const) {
    const grant: AgentGrant = { id:"test", version:1, workspace:"w", role, projects:["p"] };
    for (const group of ["single","batchable"] as const) {
      const allowed = advertisedCommands(role === "full")[group];
      for (const type of advertisedCommands(true).single) {
        const command = group === "single" ? {type} : {type:"batch",commands:[{type}]};
        const check = () => authorizeTool(grant,{workspace:"w",pinnedId:"p"},"editor_edit",{command});
        if (allowed.includes(type)) assert.doesNotThrow(check,type);
        else assert.throws(check, (error: unknown) => error instanceof ToolFailure &&
          (error.code === "denied" || (group === "batchable" && error.code === "invalid_input")), type);
      }
    }
  }
});

test("role changes retire work and keep only a still-authorized pin, never overriding Stop", () => {
  const agents = new AgentSessions();
  const session = agents.touch("chat", "Client");
  agents.pin(session,"one");
  agents.makeTeam(session,"Helpers","grant");
  agents.close("chat",true);
  const current = agents.touch("chat","Client");
  assert.notEqual(current,session);
  assert.ok(session.closed);
  assert.equal(current.projectId,"one");
  assert.equal(agents.teamOf(current),undefined);
  agents.close("chat");
  assert.equal(agents.touch("chat","Client").projectId,"");
  agents.stop("chat");
  agents.close("chat",true);
  assert.throws(()=>agents.touch("chat","Client"),/Stopped/);
});
