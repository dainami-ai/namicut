import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { ProjectStore } from "../packages/project-core/store";
import { createProject } from "../packages/project-core/index";
import { shortStep, stepLabel } from "../packages/project-core/undo-steps";

test("own edits get short step names", () => {
  const p = createProject();
  assert.equal(stepLabel({ type: "cutRange", start: 0, end: 1_400_000, ripple: true } as any, p, p), "Cut 1.4 s");
  assert.equal(stepLabel({ type: "split", id: "x", at: 1 } as any, p, p), "Split clip");
  assert.equal(stepLabel({ type: "zoomAdd" } as any, p, p), "Add zoom");
  assert.equal(shortStep("x".repeat(60)).length, 40);
  assert.ok(shortStep("x".repeat(60)).endsWith("…"));
});

test("Undo names the step it takes back, with the agent for agent edits; nothing after a restart", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nami-undo-"));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  await store.create("Sample");
  const id = store.project!.id;
  await store.commit({ type: "rename", name: "Sample two" } as any, store.project!.revision);
  assert.deepEqual(store.nextUndo, { label: "Rename project" });
  const agent = store.view(id, { author: { kind: "agent", client: "Claude Code" }, summary: "Tighten the intro and move the title card to the start of the video" });
  await agent.commit({ type: "rename", name: "Sample three" } as any, store.project!.revision);
  assert.equal(store.nextUndo?.agent, "Claude Code");
  assert.equal(store.nextUndo?.label, "Tighten the intro and move the title ca…");
  await store.history("undo", store.project!.revision);
  assert.deepEqual(store.nextUndo, { label: "Rename project" });
  assert.equal(store.nextRedo?.agent, "Claude Code");
  // A restart starts with an empty history, whatever the change log says.
  const fresh = new ProjectStore();
  await fresh.setWorkspace(root);
  await fresh.open(id);
  assert.equal(fresh.past.length, 0);
  assert.equal(fresh.nextUndo, null);
});
