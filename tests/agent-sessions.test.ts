import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentSessions } from "../apps/desktop/agent-sessions";
import { changeLogFile, describe, readChanges, recordChange } from "../packages/project-core/change-log";
import { ProjectStore } from "../packages/project-core/store";
import { PROJECT_METHODS, TOOLS, TOOL_METHODS, WRITE_METHODS } from "../packages/mcp/tools";

test("agents name or pin their project; the screen never redirects them", () => {
  const agents = new AgentSessions();
  const claude = agents.touch("s1", "Claude Code");
  assert.throws(() => agents.resolve(claude, undefined, ""), /editor_projects, then editor_open/);
  // An older agent that never names a project is pinned once to the video on screen.
  assert.deepEqual(agents.resolve(claude, undefined, "A"), { projectId: "A", pinnedNow: true });
  assert.deepEqual(agents.resolve(claude, undefined, "B"), { projectId: "A", pinnedNow: false });
  // A different explicit target is refused, never silently switched.
  assert.throws(() => agents.resolve(claude, "B", "B", (id) => `"Video ${id}"`), /pinned to "Video A".*editor_open/);
  agents.pin(claude, "B");
  assert.equal(agents.resolve(claude, "B", "A").projectId, "B");
  const codex = agents.touch("s2", "Codex");
  assert.equal(agents.resolve(codex, "C", "A").projectId, "C", "explicit projectId pins a new session");
});

test("many agents edit one project at once; names are numbered per video; Stop still refuses", () => {
  let now = Date.parse("2026-12-11T10:00:00Z");
  const agents = new AgentSessions(() => now, 10 * 60_000);
  const claude = agents.touch("s1", "Claude Code"), codex = agents.touch("s2", "Codex"), codex2 = agents.touch("s3", "Codex");
  for (const s of [claude, codex, codex2]) agents.pin(s, "A");
  // No lock: every session may write; the store checks clashes per change.
  agents.noteWrite(claude, "A");
  agents.noteWrite(codex, "A");
  agents.noteWrite(codex2, "A");
  assert.deepEqual(agents.editors("A").map((s) => s.id).sort(), ["s1", "s2", "s3"]);
  assert.equal(agents.writer("A")?.id, "s3", "the last writer is still recorded for lists");
  assert.deepEqual([claude, codex, codex2].map((s) => agents.identity(s, "A")), [
    { label: "Claude Code", color: 0 }, { label: "Codex", color: 1 }, { label: "Codex 2", color: 2 },
  ]);
  // Colours repeat after 8; the numbered name still tells them apart.
  const many = Array.from({ length: 8 }, (_, i) => agents.touch(`m${i}`, "Codex"));
  for (const s of many) agents.pin(s, "A");
  assert.deepEqual(agents.identity(many[7], "A"), { label: "Codex 10", color: (3 + 7) % 8 });
  // A video joined later numbers from 1 again.
  agents.pin(codex2, "B");
  assert.equal(agents.identity(codex2, "B").label, "Codex");
  assert.equal(agents.identity(codex2, "A").label, "Codex 2", "a session keeps its name on a video it left");
  // Idle writers drop off the editing list after the idle limit.
  now += 11 * 60_000;
  assert.deepEqual(agents.editors("A"), []);
  // Stop refuses every later call from that session only.
  agents.stop("s2");
  assert.throws(() => agents.touch("s2", "Codex"), /Stopped by the user/);
  agents.touch("s1", "Claude Code");
  agents.noteWrite(claude, "A");
  agents.clear("s2");
  assert.throws(() => agents.touch("s2", "Codex"), /Stopped by the user/, "clearing the row keeps it stopped");
  assert.ok(!agents.rows().some((r) => r.id === "s2"));
  // The connector exiting removes the row and its writer record.
  agents.close("s1");
  assert.equal(agents.writer("A"), undefined);
  assert.ok(!agents.rows().some((r) => r.id === "s1"));
});

test("rows show what each agent is doing and keep finished work waiting for the user", () => {
  const agents = new AgentSessions();
  const kimi = agents.touch("k", "Kimi");
  agents.pin(kimi, "V1");
  agents.activity(kimi, "ready", "2 results to check");
  agents.close("k");
  const row = agents.rows().find((r) => r.id === "k")!;
  assert.equal(row.state, "ready");
  assert.equal(row.projectId, "V1");
  assert.deepEqual([...agents.pinnedProjects()], [], "a closed session no longer holds its project in memory");
});

test("the change list records who changed what, follows undo/redo and stays bounded", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "namicut-changes-"));
  try {
    const agent = { author: { kind: "agent" as const, client: "Claude Code", sessionId: "s" }, summary: "Removed 3 long pauses" };
    await recordChange(dir, { kind: "commit", command: "cutRange", revision: 1, meta: agent });
    await recordChange(dir, { kind: "commit", command: "split", revision: 2 });
    let list = await readChanges(dir);
    assert.deepEqual(list.map((e) => [e.summary, e.author.kind, e.author.client]), [
      ["Removed 3 long pauses", "agent", "Claude Code"],
      ["Split a clip", "user", undefined],
    ]);
    await recordChange(dir, { kind: "undo", revision: 3 });
    assert.equal((await readChanges(dir))[1].undone, true);
    await recordChange(dir, { kind: "redo", revision: 4 });
    assert.equal((await readChanges(dir))[1].undone, undefined);
    await recordChange(dir, { kind: "undo", revision: 5 });
    await recordChange(dir, { kind: "commit", command: "rename", revision: 6 });
    list = await readChanges(dir);
    assert.deepEqual(list.map((e) => e.summary), ["Removed 3 long pauses", "Renamed the video"], "a new edit drops undone entries");
    assert.ok((await readFile(changeLogFile(dir), "utf8")).length > 0);
    assert.equal(describe({ kind: "commit", command: "layoutAdd", revision: 1 }), "Changed the layout");
    assert.equal(describe({ kind: "commit", command: "x", revision: 1, meta: { ...agent, summary: "  two\nlines " } }), "two lines");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("store views carry the agent's name and summary into the change event", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-meta-"));
  try {
    const store = new ProjectStore();
    await store.setWorkspace(root);
    const seen: any[] = [];
    store.onSessionChange = (s, change) => seen.push({ id: s.id, change });
    const shown = (await store.create("On screen"))!.id;
    const view = await store.createHidden("Agent video", { author: { kind: "agent", client: "Codex", sessionId: "s" }, summary: "Renamed for the client" });
    assert.equal(store.displayedId, shown, "creating for an agent never moves the screen");
    const bound = await store.load(view.project!.id, view.meta);
    await bound.commit({ type: "rename", name: "Client cut" }, 0);
    await bound.history("undo", 1);
    assert.deepEqual(seen.map((e) => [e.change.kind, e.change.meta?.author.client, e.change.meta?.summary]), [
      ["commit", "Codex", "Renamed for the client"],
      ["undo", "Codex", "Renamed for the client"],
    ]);
    assert.equal(store.displayedId, shown);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the tool catalogue lets every project tool name its project", () => {
  for (const tool of TOOLS) {
    const method = TOOL_METHODS[tool.name];
    assert.ok(method, `${tool.name} has an operation`);
    if (PROJECT_METHODS.has(method)) assert.ok((tool.inputSchema.properties as any).projectId, `${tool.name} accepts projectId`);
    if (WRITE_METHODS.has(method) && !["reviewResult", "reviewReport"].includes(method)) assert.ok((tool.inputSchema.properties as any).summary, `${tool.name} accepts summary`);
  }
  assert.equal(TOOLS[0].name, "editor_guide");
});

test("an agent's review notes show as Working until it answers them, then wait for the user", () => {
  const agents = new AgentSessions();
  const kimi = agents.touch("k", "Kimi");
  agents.takeTask(kimi, "V1", "packet-1", ["n1", "n2", "n3"]);
  assert.deepEqual(agents.rows()[0].task?.noteIds, ["n1", "n2", "n3"]);
  agents.answer(kimi, ["n1"], 1);
  assert.deepEqual(agents.get("k")!.task?.noteIds, ["n2", "n3"]);
  assert.notEqual(agents.get("k")!.state, "ready", "not ready while notes remain");
  agents.answer(kimi, ["n2", "n3"], 1);
  assert.equal(agents.get("k")!.task, undefined);
  assert.equal(agents.get("k")!.state, "ready");
  assert.equal(agents.get("k")!.activity, "1 result to check");
  agents.takeTask(kimi, "V1", "packet-2", ["n4"]);
  agents.stop("k");
  assert.equal(agents.get("k")!.task, undefined, "a stopped agent is no longer working on notes");
});
