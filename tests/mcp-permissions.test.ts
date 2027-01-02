import test from "node:test";
import { AgentSessions } from "../apps/desktop/agent-sessions";
import { AgentGrants } from "../apps/desktop/agent-grants";
import assert from "node:assert/strict";
import { TOOLS, TOOL_METHODS } from "../packages/mcp/tools";
import { describeTool } from "../packages/mcp/contract";
import { writesStylePrefs, authorizeTool, classifiedMethods, includesProject, ownsJob, type AgentGrant } from "../packages/mcp/permissions";
import { ToolFailure } from "../packages/mcp/failures";

const viewer: AgentGrant = { id: "first", version: 1, workspace: "one", projects: ["project-id"], role: "viewer" };
const editor: AgentGrant = { ...viewer, id: "second", role: "editor" };
const all: AgentGrant = { ...editor, projects: "workspace",
  extras: ["library", "files", "export", "publish", "external", "preferences"] };
const job = { jobId: "job-id", projectId: "project-id", grantId: editor.id, workspace: "one" };
const context = { workspace: "one", pinnedId: "project-id", job };
const call = (grant: AgentGrant, name: string, args: unknown = {}) => authorizeTool(grant, context, name, args);
function denied(fn: () => unknown) {
  assert.throws(fn, (error: unknown) => error instanceof ToolFailure && error.code === "denied" &&
    error.message === "This connection cannot perform that action.");
}

/** Refused before anything runs, with a reason the caller can act on. Existence of projects and jobs stays hidden. */
function refused(fn: () => unknown) {
  assert.throws(fn, (error: unknown) => error instanceof ToolFailure && ["denied", "invalid_input", "unsupported"].includes(error.code) &&
    !/project-id|other/.test(error.message));
}

test("each advertised tool has an explicit permission rule and known default roles", () => {
  assert.deepEqual(classifiedMethods().sort(), Object.values(TOOL_METHODS).sort());
  const read = new Set(["requestAccess", "discover", "guide", "projects", "folders", "open", "state", "pointer", "projectContext",
    "transcriptRange", "sourceFrames", "sourceSearch", "firstCut", "history", "motionSource", "inspectFrame",
    "agentPreview", "reviewImage", "pageRead", "partsRead"]);
  const edits = new Set(["edit", "reviewPacket", "reviewResult", "reviewReport", "pageWrite", "partsWrite", "partPlace", "team", "focus"]);
  const blocked = new Set(["organizeHome", "handoffUpdate", "libraryEdit", "libraryManage", "libraryAddMedia", "privatePack", "graphicMatches", "showStyles", "libraryGraphicAdd", "show", "cutout", "takeover", "agentTranscription", "processAudio", "visualCheck", "quality", "reference"]);
  for (const { name } of TOOLS) {
    const { example } = describeTool(name);
    const method = TOOL_METHODS[name];
    for (const role of [viewer, editor, all]) {
      const allowed = role === all ? !blocked.has(method) : read.has(method) || role === editor && edits.has(method);
      const invoke = () => call(role, name, example);
      if (allowed) assert.doesNotThrow(invoke, name + " " + role.id);
      else denied(invoke);
    }
  }
});

test("project choice is explicit, cannot follow the screen, and never widens on workspace changes", () => {
  const unpinned = { workspace: "one" };
  assert.throws(() => authorizeTool(viewer, unpinned, "editor_state", {}), { code: "invalid_input", message: /editor_open/ });
  const open = (id: unknown) => authorizeTool(viewer, unpinned, "editor_open", { id });
  assert.deepEqual(open("project-id"), { scope: "project", projectId: "project-id" });
  for (const id of ["other", "missing", "", null, { id: "project-id" }]) denied(() => open(id));
  denied(() => call(viewer, "editor_open", { id: "project-id", projectId: "other" }));
  denied(() => call(editor, "editor_state", { projectId: "other" }));
  denied(() => authorizeTool(all, { workspace: "two" }, "editor_projects", {}));
  denied(() => call({ ...editor, projects: [] }, "editor_projects"));
  denied(() => call({ ...viewer, projects: "workspace" }, "editor_create"));
  assert.deepEqual(["other", "project-id"].filter(p => includesProject(viewer, p)), ["project-id"]);
  const both: AgentGrant = { ...viewer, projects: ["project-id", "other"] };
  denied(() => call(both, "editor_state", { projectId: "other" }));
  assert.equal(call(both, "editor_open", { id: "other" }).projectId, "other");
  denied(() => call(viewer, "editor_edit", { role: "editor", sessionId: editor.id, command: { type: "rename" } }));
});

test("viewer distinguishes inspection from saved video, review ownership and first cut application", () => {
  for (const show of [undefined, ["frames"], ["frames", "sound"]]) call(viewer, "editor_preview", { show });
  const video = { show: ["sound", "video"] };
  denied(() => call(editor, "editor_preview", video));
  call({ ...viewer, extras: ["export"] }, "editor_preview", video);
  for (const show of ["video", [], ["frames", "other"]]) denied(() => call(all, "editor_preview", { show }));
  for (const name of ["editor_review_packet", "editor_review_frame", "editor_review_report", "editor_focus"])
    denied(() => call(viewer, name));
  call(viewer, "editor_first_cut", { action: "plan" });
  for (const action of ["apply", "prepare", "unknown"]) denied(() => call(viewer, "editor_first_cut", { action }));
  denied(() => call(viewer, "editor_first_cut", { action: "plan", writeReport: true }));
  call(editor, "editor_first_cut", { action: "apply" });
});

test("only status is a history read, including old requests without action", () => {
  call(viewer, "editor_history", { action: "status" });
  for (const args of [{}, { direction: "undo" }, { action: "redo" }]) {
    denied(() => call(viewer, "editor_history", args));
    call(editor, "editor_history", args);
  }
  denied(() => call(all, "editor_history", { action: "status", direction: "undo" }));
  denied(() => call(all, "editor_history", { action: "new" }));
});

test("unknown routes, actions and nested operations fail closed even with all optional rights", () => {
  for (const name of ["editor_future", "__proto__", "toString", "constructor", "agent_loaded"]) denied(() => call(all, name));
  for (const args of [null, true, []]) denied(() => call(all, "editor_state", args));
  const batch = (...commands: unknown[]) => call(editor, "editor_edit", { command: { type: "batch", commands } });
  const valid = { type: "wordText", id: "w", text: "One" };
  batch(valid, { type: "cutRange", start: 1, end: 2, ripple: true });
  for (const command of [null, { type: "forgetAssets" }, { type: "import" }, { type: "batch", commands: [valid] },
      { type: "future" }, { ...valid, media: [] }, { ...valid, commands: [] }]) refused(() => batch(valid, command));
  refused(() => call(all, "editor_edit", { command: { type: "motionSourceUpdate" } }));
  for (const name of ["editor_parts_write", "editor_publish_write", "editor_page_write"])
    denied(() => call(all, name, { ops: [{ op: "update" }, { op: "future" }] }));
  denied(() => call(all, "editor_post_manage", { action: "future" }));
});

test("export access checks the trusted job record, project, owner, workspace and ID", () => {
  const exporter: AgentGrant = { ...editor, extras: ["export"] };
  const args = { jobId: job.jobId };
  for (const name of ["editor_export_cancel", "editor_export_retry", "editor_export_status"]) {
    call(exporter, name, args);
    denied(() => call(editor, name, args));
    denied(() => call({ ...viewer, extras: ["export"] }, name, args));
    denied(() => authorizeTool(exporter, { workspace: "one" }, name, { ...args, job }));
    for (const changed of [{ workspace: "other" }, { projectId: "other" }, { jobId: "other" }, { grantId: "other" }])
      denied(() => authorizeTool(exporter, { ...context, job: { ...job, ...changed } }, name, args));
  }
  assert.deepEqual([job, { ...job, grantId: viewer.id }].filter(row => ownsJob(exporter, row)), [job]);
});

test("file checks, preferences, transfer and posting are independent grants", () => {
  const library: AgentGrant = { ...viewer, extras: ["library"] };
  call(library, "editor_style_prefs");
  denied(() => call(library, "editor_style_prefs", { add: { note: "wide" } }));
  call({ ...library, extras: ["library", "preferences"] }, "editor_style_prefs", { add: { note: "wide" } });
  const files: AgentGrant = { ...viewer, extras: ["files"] };
  call(files, "editor_replace_media", { dryRun: true });
  denied(() => call(files, "editor_replace_media", { dryRun: false }));
  denied(() => call(all, "editor_replace_media", { dryRun: "false" }));
  const publishing: AgentGrant = { ...editor, extras: ["publish"] };
  call(publishing, "editor_publish_write", { ops: [{ op: "title.set", text: "One" }] });
  call(publishing, "editor_publish_write", { ops: [{ op: "app.route", app: "youtube", to: "hand" }] });
  denied(() => call(publishing, "editor_publish_write", { ops: [{ op: "cover.add", source: "file" }] }));
  for (const name of ["editor_publish_send", "editor_publish_review_status", "editor_post_manage"]) {
    const args = describeTool(name).example;
    denied(() => call(publishing, name, args));
    denied(() => call({ ...editor, extras: ["external"] }, name, args));
    call({ ...editor, extras: ["publish", "external"] }, name, args);
  }
});

test("issued credentials bind the grant, never the host label or supplied arguments", () => {
  const access = new AgentGrants("one");
  const projects = ["project-id"];
  const a = access.issue(projects);
  const b = access.issue(projects, "editor");
  projects.push("other");
  const action = { revision: 1, command: { type: "rename", name: "My film" } };
  const ask = (token: string, name = "editor_state", args = {}) =>
    access.authorize("Bearer " + token, context, name, args);
  const first = ask(a.token);
  assert.equal(first.grant.role, "viewer");
  assert.equal(first.grant.id, a.id);
  assert.equal(ask(b.token, "editor_edit", action).grant.id, b.id);
  assert.ok(!JSON.stringify(first).includes(a.token));
  assert.ok(!JSON.stringify(access).includes(a.token));
  denied(() => ask(a.token, "editor_edit", { ...action, grantId: b.id }));
  denied(() => ask(a.token, "editor_open", { id: "other" }));
  refused(() => ask(a.token, "editor_state", { prepare: true }));
  denied(() => ask(b.id));
  denied(() => ask("0".repeat(64)));
  denied(() => access.issue([]));
  denied(() => new AgentGrants("one").authorize("Bearer " + a.token, context, "editor_state", {}));
  access.revoke(a.id);
  denied(first.assertCurrent);
  denied(() => ask(a.token));
  const second = ask(b.token);
  second.assertCurrent();
  access.close();
  denied(second.assertCurrent);
  denied(() => ask(b.token));
  denied(() => access.issue(["project-id"]));
});

test("revoke blocks an in-flight read, a queued commit and new retries without affecting the other grant", async () => {
  const access = new AgentGrants("one");
  const a = access.issue(["project-id"], "editor");
  const b = access.issue(["project-id"]);
  const invoke = () => access.authorize("Bearer " + a.token, context, "editor_edit",
    { revision: 1, command: { type: "rename", name: "New" }, requestId: "r" });
  const write = invoke();
  const read = access.authorize("Bearer " + a.token, context, "editor_state", {});
  let committed = false;
  const queued = Promise.resolve().then(() => { write.assertCurrent(); committed = true; });
  const result = Promise.resolve("private").then(data => { read.assertCurrent(); return data; });
  access.revoke(a.id);
  await Promise.all([assert.rejects(queued, { code: "denied" }), assert.rejects(result, { code: "denied" })]);
  assert.equal(committed, false);
  denied(invoke);
  access.authorize("Bearer " + b.token, context, "editor_state", {}).assertCurrent();
});

test("downgrade invalidates work already authorized and changes the retry namespace", () => {
  const access = new AgentGrants("one");
  const a = access.issue(["project-id"], "editor");
  const request = () => access.authorize("Bearer " + a.token, context, "editor_edit",
    { revision: 1, command: { type: "rename", name: "New" }, requestId: "retry" });
  const pending = request();
  access.setRole(a.id, "viewer");
  denied(pending.assertCurrent);
  denied(request);
  const read = access.authorize("Bearer " + a.token, context, "editor_state", {});
  assert.equal(read.grant.id, a.id);
  assert.ok(read.grant.version > pending.grant.version);
  access.setRole(a.id, "editor");
  denied(pending.assertCurrent);
  assert.ok(request().grant.version > read.grant.version);
  access.revoke(a.id);
  denied(() => access.setRole(a.id, "editor"));
});

test("paired team and placement schemas reject shared-only fields and cached calls", () => {
  const access = new AgentGrants("one");
  const token = "Bearer " + access.issue(["project-id"], "editor").token;
  const check = (tool: string, args: object) => access.authorize(token, context, tool, args);
  const place = { revision: 2, partsVersion: 3, partId: "section" };
  check("editor_team", { name: "Film" });
  check("editor_part_place", place);
  for (const unsafe of [{ graphics: [{ source: "external" }] }, { sounds: [] }, { screenLook: true },
    { layout: { kind: "screen", source: "unknown" } }, { picks: [] }])
    refused(() => check("editor_part_place", { ...place, ...unsafe }));
  const update = { op: "update", id: "section" };
  const write = (extra: object) => check("editor_parts_write", { version: 1, ops: [{ ...update, ...extra }] });
  write({ picks: [{ assetId: "b-roll", in: 0, out: 10 }] });
  for (const unsafe of [{ placed: { clipIds: ["original"] } }, { helper: "Lead" },
    { picks: [{ assetId: "b-roll", in: 0, out: 10, path: "outside" }] }, { status: "placed" }])
    refused(() => write(unsafe));
  denied(() => check("editor_takeover", { from: "other", userSaid: "take over" }));
});

test("paired teams enforce project, approval and run boundaries, even with the right join code", () => {
  const agents = new AgentSessions();
  const open = (id: string, project = "A") => {
    const session = agents.touch(id, "Same label");
    agents.pin(session, project);
    return session;
  };
  const lead = open("lead"), helper = open("helper"), bystander = open("other"), elsewhere = open("elsewhere", "B");
  const { code } = agents.makeTeam(lead, "One", "grant");
  const area = { team: code, name: "Hook", start: 0, end: 100 };
  assert.throws(() => agents.focus(elsewhere, area, "grant"));
  assert.throws(() => agents.focus(bystander, area, "other-grant"));
  assert.throws(() => agents.focus(bystander, area));
  assert.throws(() => agents.focus(helper, { ...area, end: -1 }, "grant"));
  assert.equal(agents.teamOf(helper), undefined);
  agents.focus(lead, { name: "Overview", start: 100, end: 200 }, "grant");
  assert.equal(agents.focus(lead, area, "grant").sharedSession, true);
  assert.equal(agents.area(lead)?.name, "Overview");
  agents.focus(helper, area, "grant");
  assert.equal(agents.ownerTeam(lead), agents.ownerTeam(helper));
  assert.notEqual(agents.ownerTeam(lead), code);
  assert.ok(!JSON.stringify(agents.rows()).includes(agents.ownerTeam(lead)!));
  assert.throws(() => agents.makeTeam(helper, "Two", "grant"));
  assert.deepEqual(agents.warnings(bystander, "A", area, false, true), []);
  assert.ok(agents.warnings(lead, "A", area, false, true).length);
  assert.deepEqual(agents.stopTeam(helper.id), []);
  assert.deepEqual(agents.stopTeam(lead.id), ["lead", "helper"]);
  assert.throws(() => agents.touch("helper", "Other"));
  assert.throws(() => agents.focus(bystander, area, "grant"));
  assert.equal(agents.touch("other", "Same label"), bystander);
  const next = agents.makeTeam(bystander, "One", "grant");
  assert.notEqual(next.code, code);
  agents.pin(bystander, "B");
  assert.equal(agents.teamOf(bystander), undefined);
  assert.equal(agents.team(next.code), undefined);
});

test("future feedback and graphic defaults require approval while assessments remain reads", () => {
  for (const args of [{}, { graphics: { action: "read" } }, { feedback: { action: "read" } }, { feedback: { action: "assess" } }])
    assert.equal(writesStylePrefs(args), false);
  for (const args of [{ add: {} }, { graphics: { action: "remember" } }, { graphics: { action: "forget" } },
    ...["remember", "replace", "forget"].map(action => ({ feedback: { action } }))])
    assert.equal(writesStylePrefs(args), true);
});

test("the 0.11 catalogue retires only the window arrangement alias alongside Library and sharing additions", () => {
  const released = [
    "editor_add_motion", "editor_create", "editor_cutout", "editor_discover",
    "editor_edit", "editor_export", "editor_export_cancel", "editor_export_list",
    "editor_export_retry", "editor_export_status", "editor_export_submit", "editor_first_cut",
    "editor_focus", "editor_frame", "editor_guide", "editor_history",
    "editor_import", "editor_import_transcript", "editor_library_get", "editor_library_list",
    "editor_materials_add", "editor_motion_project", "editor_motion_source", "editor_open",
    "editor_page_read", "editor_page_write", "editor_part_place", "editor_parts_read",
    "editor_parts_write", "editor_pointer", "editor_post_manage", "editor_post_record",
    "editor_posts", "editor_preview", "editor_process_audio", "editor_project_context",
    "editor_projects", "editor_publish_read", "editor_publish_review_status", "editor_publish_send",
    "editor_publish_write", "editor_quality", "editor_reference", "editor_replace_media",
    "editor_review_frame", "editor_review_image", "editor_review_packet", "editor_review_report",
    "editor_select_guidance", "editor_show", "editor_show_beside", "editor_source_frames",
    "editor_source_search", "editor_state", "editor_style_prefs", "editor_takeover",
    "editor_team", "editor_transcribe", "editor_transcript_range", "editor_update_motion_source",
    "editor_visual_check",
  ];
  const additions = ["editor_folders", "editor_organize", "editor_graphic_add", "editor_graphic_matches", "editor_pack", "editor_library_add", "editor_library_edit", "editor_library_manage", "editor_show_styles", "editor_handoff_update", "editor_request_access"];
  assert.deepEqual(TOOLS.map(t => t.name).sort(), [...released.filter(name => name !== "editor_show_beside"), ...additions].sort());
});

test("a mistake in an edit is named, not reported as missing access", () => {
  const code = (value: string, pattern: RegExp) => (error: unknown) => error instanceof ToolFailure && error.code === value && pattern.test(error.message);
  const target = (role: "editor" | "full") => {
    const grants = new AgentGrants("/workspace");
    const { token } = grants.issue(["one"], role);
    return (args: unknown) => grants.authorize("Bearer " + token, { workspace: "/workspace", pinnedId: "one" }, "editor_edit", args);
  };
  const editor = target("editor"), full = target("full");
  assert.throws(() => full({ revision: 1, command: { type: "zoomIn" } }), code("unsupported", /Unknown edit command/));
  assert.throws(() => full({ revision: 1, command: { type: "batch", commands: [{ type: "insert" }] } }), code("invalid_input", /cannot go inside a batch/));
  assert.throws(() => full({ command: { type: "rename" } }), code("invalid_input", /revision/));
  assert.throws(() => editor({ revision: 1, command: { type: "effectAdd" } }), code("denied", /needs Full access/));
  for (const type of ["slowZoom", "layerBlend", "zoomRepair"]) for (const call of [editor, full])
    assert.doesNotThrow(() => call({ revision: 1, command: { type } }));
  assert.throws(() => editor({ revision: 1, command: { type: "slowZoom", commands: [] } }), code("denied", /./));
});
