import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, mkdir, writeFile, rm, symlink, realpath } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { AgentGrants } from "../apps/desktop/agent-grants";
import { inputRoots, sourceFolder } from "../apps/desktop/agent-production";
import { methodRoles, type AgentRole } from "../packages/mcp/roles";
import { pairedExample, scopedTools } from "../packages/mcp/paired";
import { reference } from "../packages/mcp/reference";
import { TOOL_METHODS, TOOLS } from "../packages/mcp/tools";
import { approvedFile } from "../packages/project-core/asset-roots";
import { operationScope } from "../packages/project-core/operation-scope";

test("every MCP method has a role, a valid example, and a current reference", async () => {
  assert.deepEqual(Object.keys(methodRoles).sort(), Object.values(TOOL_METHODS).sort());
  assert.equal((await readFile("docs/mcp/tools.md", "utf8")).replace(/\r\n/g, "\n"), reference());
  const grants = new AgentGrants("one");
  function connection(role: AgentRole, projects: "workspace" | string[], options = {}) {
    const { id, token } = grants.issue(projects, role, [], options);
    const auth = "Bearer " + token;
    const job = { jobId: "job-id", grantId: id, workspace: "one", projectId: "project-id" };
    const context = { workspace: "one", pinnedId: job.projectId, job };
    const tools = scopedTools(grants.authenticate(auth)).map(t => t.name);
    return { tools, call: (name: string, args: unknown, workspace = "one") =>
      grants.authorize(auth, { ...context, workspace }, name, args) };
  }
  const viewer = connection("viewer", ["project-id"]);
  const editor = connection("editor", ["project-id"]);
  const full = connection("full", ["project-id"]);
  const trusted = connection("full", "workspace", { library: true, posting: true });
  assert.deepEqual([viewer, editor, full, trusted].map(c => c.tools.length), [9, 16, 46, 56]);
  assert.deepEqual(trusted.tools, TOOLS.map(tool => tool.name));
  for (const { name } of TOOLS) {
    const example = pairedExample(name);
    for (const c of [viewer, editor, full, trusted]) {
      if (c.tools.includes(name)) assert.doesNotThrow(() => c.call(name, example), name);
      else assert.throws(() => c.call(name, example), /cannot perform/, name);
    }
    assert.throws(() => trusted.call(name, example, "two"), /cannot perform/, name);
    if (trusted.call(name, example).target.scope === "project")
      assert.throws(() => full.call(name, { ...example, [name === "editor_open" ? "id" : "projectId"]: "other" }), /cannot perform/, name);
  }
  const effect = { type: "maskRemove", id: "mask" };
  const batch = (...commands: unknown[]) => ({ revision: 1, command: { type: "batch", commands } });
  assert.doesNotThrow(() => full.call("editor_edit", batch(effect)));
  assert.throws(() => editor.call("editor_edit", batch(effect)));
  assert.throws(() => full.call("editor_edit", batch(effect, { type: "import" })));
  assert.throws(() => full.call("editor_edit", { revision: 1, command: { type: "assetRelink" } }));
});

test("source aliases stay inside the approved project or folder and stop on revoke", async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "namicut-inputs-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const [workspace, profile, folder] = ["work", "profile", "shared"].map(s => path.join(root, s));
  const directory = path.join(workspace, "video");
  for (const dir of [profile, folder, path.join(directory, "media")]) await mkdir(dir, { recursive: true });
  for (const dir of [root, profile, workspace, directory]) await assert.rejects(sourceFolder(dir, workspace, profile));
  const row = { id: "id", name: "Test", slot: "desktop", role: "full" as const, projects: ["video"], folder };
  const inputs = await inputRoots(directory, row, workspace, profile);
  const video = path.join(folder, "clip.mp4");
  const outside = path.join(workspace, "private.mp4");
  for (const f of [video, outside, path.join(folder, ".hidden")]) await writeFile(f, "");
  if (process.platform !== "win32") await symlink(outside, path.join(folder, "link.mp4"));
  let active = true;
  await operationScope.run({ inputs, check: () => { if (!active) throw new Error("revoked"); } }, async () => {
    assert.equal(await approvedFile(inputs, "source/clip.mp4"), video);
    for (const f of [outside, "source/../work/private.mp4", "source/link.mp4", "source/.hidden"])
      await assert.rejects(approvedFile(inputs, f));
    active = false;
    await assert.rejects(approvedFile(inputs, video), /revoked/);
  });
});
