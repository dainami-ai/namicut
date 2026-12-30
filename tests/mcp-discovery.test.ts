import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { createProject, type Clip } from "../packages/project-core/index";
import { TOOLS, TOOL_METHODS } from "../packages/mcp/tools";
import { AGENT_GUIDE } from "../packages/mcp/guide";
import { guide, GUIDE_TOPICS } from "../packages/mcp/topics";
import { capabilities, describeTool, recordsEdit } from "../packages/mcp/contract";
import { callEditor } from "../packages/mcp/client";
import { failure, refusal } from "../packages/mcp/failures";
import { readPointer } from "../apps/desktop/pointer";
import { RequestResults } from "../apps/desktop/agent-sessions";
import { discover, normalizeReveal, requestIdentity, transcriptRange, validateRequest } from "../apps/desktop/agent-discovery";

test("all advertised tools have a route, effects, recovery and a schema-valid example", () => {
  const names = TOOLS.map(t => t.name).sort();
  assert.deepEqual(names, Object.keys(TOOL_METHODS).sort());
  assert.deepEqual(names, Object.values(capabilities()).flat().sort());
  const validator = new AjvJsonSchemaValidator();
  for (const name of names) {
    const detail = describeTool(name);
    const checked = validator.getValidator(detail.inputSchema)(detail.example);
    assert.ok(checked.valid, name + ": " + checked.errorMessage);
    assert.ok(detail.effects.length && detail.returns && detail.retry && detail.recovery);
    validateRequest(name, detail.example);
  }
  assert.equal(recordsEdit("firstCut", { action: "plan" }), false);
  assert.equal(recordsEdit("firstCut", { action: "apply" }), true);
  assert.equal(recordsEdit("replaceMedia", { dryRun: true }), false);
  assert.equal(recordsEdit("privatePack", {action:"draft"}), false);
  assert.equal(recordsEdit("firstCut", {action:"status"}), false);
  assert.equal(recordsEdit("firstCut", {action:"prepare"}), true);
  validateRequest("editor_first_cut", {action:"plan", options:{preserve:[{startUs:2,endUs:4}]}});
  assert.deepEqual(describeTool("editor_first_cut").variants, { prepare: ["edit"], status: ["read"], plan: ["read"], apply: ["edit"] });
  assert.deepEqual(describeTool("editor_style_prefs").variants?.add, ["preferences"]);
  assert.ok(describeTool("editor_publish_send").effects.includes("external"));
  assert.throws(() => describeTool("constructor"), { code: "unsupported" });
});

test("reveals have a strict tab contract, with placement compatibility only at dispatch", () => {
  assert.deepEqual(describeTool("editor_show").effects, ["show"]);
  assert.throws(() => describeTool("editor_show_beside"), { code: "unsupported" });
  assert.doesNotMatch(AGENT_GUIDE, /editor_show_beside|beside:true/);
  validateRequest("editor_show", {});
  for (const tab of ["edit", "page", "post"]) validateRequest("editor_show", { projectId: "one", tab });
  for (const args of [{ tab: "publish" }, { tab: null }, { projectId: "" }, { beside: true }])
    assert.throws(() => validateRequest("editor_show", args), { code: "invalid_input" });
  const cached = normalizeReveal("editor_show_beside", { projectId: "one" });
  assert.deepEqual(cached, { name: "editor_show", args: { projectId: "one" } });
  assert.throws(() => normalizeReveal("editor_show_beside", { tab: "page" }), { code: "invalid_input" });
  for (const beside of [true, false]) {
    const input = { styleIds: ["one"], beside };
    assert.throws(() => validateRequest("editor_show_styles", input), { code: "invalid_input" });
    const { name, args } = normalizeReveal("editor_show_styles", input);
    assert.deepEqual(args, { styleIds: ["one"] });
    validateRequest(name, args);
  }
  for (const input of [{ beside: 1 }, { beside: true, apply: true }]) {
    const { name, args } = normalizeReveal("editor_show_styles", input);
    assert.throws(() => validateRequest(name, args), { code: "invalid_input" });
  }
});

test("showing styles needs no project, never authorizes edits and takes a bounded shortlist", () => {
  const tool = "editor_show_styles";
  assert.deepEqual(describeTool(tool).effects, ["show"]);
  assert.equal(recordsEdit(TOOL_METHODS[tool],{}),false);
  validateRequest(tool,{});
  validateRequest(tool,{styleIds:["one","two"]});
  for (const args of [{styleIds:["one","one"]}, {styleIds:[""]}, {styleIds:[]},
    {styleIds:Array.from({length:13},(_,i)=>String(i))},{apply:true}, {beside:"yes"}])
    assert.throws(()=>validateRequest(tool,args), {code:"invalid_input"});
});

test("discovery is compact, honors hidden selections and never returns the full project or the guide", () => {
  const project = createProject("Active");
  project.transcript = [{ id: "word", text: "private text", start: 10, end: 20, assetId: "asset" }];
  const pointer = readPointer({ projectId: project.id, wordKeys: ["secret"], clipIds: ["clip"], parts: { words: false } });
  const result = discover("2", "1", project.id, "other", project, pointer);
  assert.ok(result.warning && result.target?.pinned);
  assert.equal(result.target.id, project.id);
  assert.equal(result.shownId, "other");
  assert.equal(result.target.revision, project.revision);
  assert.deepEqual(result.selection?.clipIds, ["clip"]);
  assert.doesNotMatch(JSON.stringify(result), /secret|private text|workspacePath|mcpCommand|accessToken/);
  assert.ok(JSON.stringify(result).length < 3000);
  assert.equal(discover("2", null, "", "").target, null);
  assert.equal(guide(), AGENT_GUIDE);
  assert.ok(guide("start").length < 700);
  assert.match(guide("first-cut"), /editor_first_cut/);
  assert.doesNotMatch(guide("first-cut"), /editor_publish_send/);
  assert.throws(() => guide("not-a-topic"), { code: "unsupported" });
  for (const topic of GUIDE_TOPICS) assert.ok(guide(topic));
});

test("transcript pages respect timeline speed, overlap, muted clips and revision", () => {
  const project = createProject("Transcript");
  const clip = { id: "a", assetId: "asset", in: 200, start: 1000, duration: 400, speed: 2 } as Clip;
  project.clips = [clip, { ...clip, id: "b", muted: true }];
  project.transcript = [0, 1, 2].map(i => ({ id: "w"+i, text: "word"+i, start: 200+i*200, end: 400+i*200, assetId: "asset" }));
  const args = { start: 1050, end: 1200, limit: 1 };
  const first = transcriptRange(project, args);
  assert.deepEqual(first.words.map(w => [w.key, w.start, w.end]), [["a-w0",1000,1100]]);
  assert.equal(first.nextOffset, 1);
  const next = { ...args, offset: first.nextOffset, revision: first.revision };
  const second = transcriptRange(project, next);
  assert.equal(second.words[0].key, "a-w1");
  assert.equal(second.nextOffset, null);
  project.revision++;
  assert.throws(() => transcriptRange(project, next), { code: "changed" });
});

test("narrow tools validate before dispatch, including nested cuts and preview limits", () => {
  for (const [name, args] of [
    ["editor_first_cut", { action: "apply" }],
    ["editor_first_cut", { action: "plan", options: { keeps: [{ startUs: 5, endUs: 2 }] } }],
    ["editor_first_cut", { action: "plan", options: { trimHeadTail: "yes" } }],
    ["editor_frame", { time: -1, revision: 1 }],
    ["editor_preview", { start: 0, end: 60000001 }],
    ["editor_preview", { start: 0, end: 100, show: ["bad"] }],
    ["editor_transcript_range", { start: 0, end: 100, limit: 201 }],
    ["editor_transcript_range", { start: 0, end: 100, offset: 1 }],
    ["editor_discover", { includeKeys: true }],
    ["editor_edit", { requestId: "a".repeat(121) }],
  ] as const) assert.throws(() => validateRequest(name, args), { code: "invalid_input" }, name);
  validateRequest("editor_first_cut", { action: "apply", revision: 4, options: { keeps: [{ startUs: 0, endUs: 20 }] } });
});

test("retry separates callers and projects and refuses changed inputs even while in flight", async () => {
  let now = 0;
  const results = new RequestResults(() => now, 100);
  const id = (session = "s", project = "p", tool = "editor_edit", command: object = { a: 1, b: 2 }) =>
    requestIdentity([session, "app", "setup"], project, tool, { requestId: "r", command });
  const { key, signature } = id();
  let done!: () => void;
  results.remember(key, new Promise(resolve => { done = () => resolve({ ok: true }); }), signature);
  now = 200;
  assert.equal(results.lookupRetry(id("other").key, signature), undefined);
  assert.equal(results.lookupRetry(id("s", "other").key, signature), undefined);
  for (const changed of [id("s","p","editor_history"),id("s","p","editor_edit",{ b: 3 })])
    assert.throws(() => results.lookupRetry(key, changed.signature), { code: "request_conflict" });
  const retry = results.lookupRetry(key, id("s","p","editor_edit",{ b: 2, a: 1 }).signature);
  done();
  assert.deepEqual(await retry, { ok: true, repeatedRequest: true });
  results.clear();
  assert.equal(results.lookupRetry(key, signature), undefined);
});

test("a lost write response never repeats the edit and structured conflict data survives", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mcp-discovery-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "connection.json");
  await assert.rejects(callEditor(file, "editor_discover", {}), { code: "offline" });
  await writeFile(file, JSON.stringify({ url: "http://127.0.0.1:1234/tools", token: "fixture" }));
  let calls = 0;
  await assert.rejects(callEditor(file, "editor_edit", {}, {}, async () => {
    calls++;
    throw new Error("socket lost");
  }), { code: "unknown_result" });
  assert.equal(calls, 1);
  await assert.rejects(callEditor(file, "editor_edit", {}, {}, async () => {
    calls++;
    return new Response("", { status: 401 });
  }), { code: "denied" });
  assert.equal(calls, 2);
  await assert.rejects(callEditor(file, "editor_discover", {}, {}, async () => new Response("", {status: 401})), { code: "denied" });
  const blockers = [{ changeId: "item" }];
  assert.deepEqual(failure(refusal({ code: "blocked", error: "Undo", blockers })).blockers, blockers);
});

test("creation reports misplaced canvas options and missing revisions are input errors",()=>{
  assert.throws(()=>validateRequest("editor_create",{name:"Ad",width:960,height:540,fps:24}),/canvas/);
  for(const tool of ["editor_edit","editor_import","editor_quality"])
    assert.throws(()=>validateRequest(tool,{}),{code:"invalid_input",message:/revision/});
  validateRequest("editor_import",{revision:0,files:["take.mov"]});
});
