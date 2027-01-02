import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, mkdir, rename, writeFile, rm, symlink, realpath } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { AgentGrants } from "../apps/desktop/agent-grants";
import { PartsHelpersService } from "../apps/desktop/parts-helpers-service";
import { ProjectStore } from "../packages/project-core/store";
import { readParts } from "../packages/project-core/parts";
import { createProject } from "../packages/project-core";
import { canReveal, samplePrompt } from "../apps/desktop/agent-sample";
import { editDetails, inputRoots, sampleInputs, sourceFolder } from "../apps/desktop/agent-production";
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
    const definitions = scopedTools(grants.authenticate(auth));
    const tools = definitions.map(t => t.name);
    return { tools, definitions, call: (name: string, args: unknown, workspace = "one") =>
      grants.authorize(auth, { ...context, workspace }, name, args) };
  }
  const viewer = connection("viewer", ["project-id"]);
  const editor = connection("editor", ["project-id"]);
  const full = connection("full", ["project-id"]);
  const trusted = connection("full", "workspace", { library: true, posting: true });
  assert.deepEqual([viewer, editor, full, trusted].map(c => c.tools.length), [11, 18, 55, 71]);
  assert.deepEqual(trusted.tools, TOOLS.map(tool => tool.name));
  for (const tab of ["page", "edit", "post"]) {
    assert.doesNotThrow(() => full.call("editor_show", { tab }));
    assert.throws(() => full.call("editor_show", { tab, projectId: "other" }));
    for (const restricted of [viewer, editor])
      assert.throws(() => restricted.call("editor_show", { tab }));
  }
  assert.throws(() => full.call("editor_show_styles", {}));
  assert.doesNotThrow(() => trusted.call("editor_show_styles", {}));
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
  for (const name of ["editor_transcribe", "editor_process_audio", "editor_reference", "editor_visual_check", "editor_quality"]) {
    assert.ok(full.tools.includes(name) && !viewer.tools.includes(name) && !editor.tools.includes(name));
  }
  const demo = { action: "actions", revision: 1, assetId: "screen" };
  for (const role of [viewer, editor, full]) {
    const state = role.definitions.find(t => t.name === "editor_state")!;
    assert.equal("demo" in state.inputSchema.properties, role === full);
    if (role !== full) assert.throws(() => role.call("editor_state", { demo }));
  }
  assert.doesNotThrow(() => full.call("editor_state", { demo }));
  assert.throws(() => full.call("editor_state", { demo, projectId: "other" }));
  assert.throws(() => full.call("editor_state", { demo: { ...demo, url: "private" } }));
  const detail = { revision: 1, clipIds: ["picture"], captionOffset: 0 };
  for (const role of [viewer, editor]) assert.throws(() => role.call("editor_state", { detail }));
  assert.doesNotThrow(() => full.call("editor_state", { detail }));
  assert.throws(() => full.call("editor_state", { detail: { ...detail, includePaths: true } }));
  const effect = { type: "maskRemove", id: "mask" };
  const batch = (...commands: unknown[]) => ({ revision: 1, command: { type: "batch", commands } });
  for (const type of ["gradeApply", "gradeRemove", "gradeSave", "speedRamp", "audioApply",
    "pictureFix", "gradeMatch", "trackMask", "cutTransition", "subjectBackground", "zoomAuto", "demoApply"]) {
    const args = { revision: 1, command: { type } };
    assert.doesNotThrow(() => full.call("editor_edit", args));
    assert.throws(() => editor.call("editor_edit", args));
    assert.throws(() => full.call("editor_edit", batch(effect, { type })));
  }
  // Words on a placed graphic: its declared controls, never its source, files or length.
  const words = { type: "motionUpdate", id: "m", clipId: "g", parameters: { title: "New" } };
  assert.doesNotThrow(() => full.call("editor_edit", { revision: 1, command: words }));
  assert.throws(() => editor.call("editor_edit", { revision: 1, command: words }));
  for (const extra of [{ source: "<p/>" }, { package: {} }, { media: [] }, { duration: 1 }])
    assert.throws(() => full.call("editor_edit", { revision: 1, command: { ...words, ...extra } }));
  assert.doesNotThrow(() => full.call("editor_edit", batch({ type: "caption" })));
  assert.throws(() => editor.call("editor_edit", batch({ type: "caption" })));
  for (const command of [{ type: "gradeCopy" }, { type: "gradeSave", cubePath: "x" },
    { type: "gradeMatch", commands: [] }, { type: "batch", commands: [{ type: "batch", commands: [effect] }] }])
    assert.throws(() => full.call("editor_edit", { revision: 1, command }));
  assert.doesNotThrow(() => full.call("editor_edit", batch(effect)));
  assert.throws(() => editor.call("editor_edit", batch(effect)));
  assert.throws(() => full.call("editor_edit", batch(effect, { type: "import" })));
  assert.throws(() => full.call("editor_edit", { revision: 1, command: { type: "assetRelink" } }));
});

test("Full details page editable IDs without exposing private grade data or unrelated sources", () => {
  const project = createProject();
  const revision = project.revision;
  project.captions = Array.from({ length: 51 }, (_, i) => ({ id: String(i), text: "Hi", start: i, duration: 1 }));
  project.grades = [{ id: "grade", name: "Warm", version: 1, params: {}, cube: "private", direction: "private" }];
  const result = editDetails(project, { revision, gradeOffset: 0, captionOffset: 0 });
  assert.deepEqual(result.grades?.items, [{ id: "grade", name: "Warm" }]);
  assert.equal(result.captions?.next, 50);
  assert.equal(editDetails(project, { revision, captionOffset: 50 }).captions?.items[0].id, "50");
  assert.throws(() => editDetails(project, { revision: revision + 1 }));
  assert.throws(() => editDetails(project, { revision, clipIds: ["missing"] }));
  assert.throws(() => editDetails(project, { revision, captionOffset: -1 }));
});

test("only a confirmed Edit request from the same agent can leave its sample", () => {
  for (const tab of ["edit", "page", "post", "library"]) {
    assert.equal(canReveal(true, tab), true);
    assert.equal(canReveal(false, tab, "one"), false);
    assert.equal(canReveal(undefined, tab), false);
    assert.equal(canReveal("one", tab), false);
    assert.equal(canReveal("one", tab, "two"), false);
    assert.equal(canReveal("one", tab, "one"), tab === "edit");
  }
});

test("the first edit imports exactly the bundled photos without a source folder", async () => {
  const dir = await realpath("assets/hush-one");
  const files = ["sample/Oat.jpg", "sample/Orchid.jpg", "sample/Ocean.jpg"];
  for (const library of [true, false]) {
    const prompt = samplePrompt(library);
    assert.ok(prompt.includes(JSON.stringify(files)));
    assert.equal(prompt.includes("Big Cursor"), library);
  }
  const inputs = sampleInputs(dir, files);
  await operationScope.run({ inputs, check: () => {} }, async () => {
    for (const file of files) assert.equal(await approvedFile(inputs, file), path.join(dir, path.basename(file)));
    for (const file of ["sample/../Oat.jpg", "sample/other.jpg", "sample/Oat.jpg/extra", "sample/../../package.json"]) {
      assert.deepEqual(sampleInputs(dir, [file]), []);
      await assert.rejects(approvedFile(inputs, file));
    }
  });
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
    active = true;
  });
  // The active style's own sounds and pictures: only those it lists, only for imports, and only with library access.
  const pin = { path: "library-pins/abc", files: [{ path: "sounds/pop.wav", role: "audio" }, { path: "STYLE.md", role: "guide" }, { path: "sounds/linked.wav", role: "audio" }] } as any;
  for (const f of ["abc/sounds/pop.wav", "abc/sounds/other.wav", "abc/STYLE.md", "old/sounds/pop.wav"]) {
    await mkdir(path.dirname(path.join(directory, "library-pins", f)), { recursive: true });
    await writeFile(path.join(directory, "library-pins", f), "");
  }
  if (process.platform !== "win32") await symlink(outside, path.join(directory, "library-pins/abc/sounds/linked.wav"));
  const ids = async (library: boolean, style?: any) =>
    (await inputRoots(directory, { ...row, library }, workspace, profile, style)).map(r => r.id).filter(id => id.startsWith("library-pins"));
  assert.deepEqual([await ids(true, pin), await ids(false, pin), await ids(true)], [["library-pins/abc/sounds/pop.wav"], [], []]);
  const styled = await inputRoots(directory, { ...row, library: true }, workspace, profile, pin);
  await operationScope.run({ inputs: styled, check: () => {} }, async () => {
    const sound = path.join(directory, "library-pins/abc/sounds/pop.wav");
    assert.equal(await approvedFile(styled, "library-pins/abc/sounds/pop.wav"), sound);
    assert.equal(await approvedFile(styled, sound), sound);
    for (const f of ["abc/sounds/other.wav", "abc/STYLE.md", "old/sounds/pop.wav", "abc/sounds/linked.wav", "../../private.mp4", "abc/sounds/pop.wav/x"])
      await assert.rejects(approvedFile(styled, "library-pins/" + f), f);
  });
});

for (const interrupted of [false, true]) {
  test("a committed placement survives revocation" + (interrupted ? " and recovery on reopen" : ""), async t => {
    const root = await mkdtemp(path.join(tmpdir(), "namicut-placement-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const store = new ProjectStore();
    let warnings = 0;
    store.enableHistory(() => warnings++);
    await store.setWorkspace(root);
    const project = (await store.create("Placement"))!;
    const service = new PartsHelpersService({
      emit: () => {}, stopProjectSessions: () => [], activeProjectHelpers: () => [],
      loadLibraryGraphic: async () => { throw new Error("unused"); },
      readProjectContext: async () => { throw new Error("unused"); },
      prepareMotion: async m => m,
    });
    const { version } = await service.write(store, { version: 0, ops: [{ op: "propose", id: "intro", name: "Intro" }] });
    const file = path.join(store.directory, "parts.nami.json");
    const session = store.session!;
    const persist = session.persist.bind(session);
    let active = true;
    const check = () => { if (!active) throw new Error("Revoked"); };
    session.persist = async next => {
      await persist(next);
      active = false;
      if (interrupted) {
        await rename(file, file + ".old");
        await mkdir(file);
      }
    };
    const placement = operationScope.run({ check }, () => service.place(store, {
      partId: "intro", layout: { kind: "screen", start: 0, duration: 500000 },
    }, project.revision, { version, check }));
    if (interrupted) {
      await assert.rejects(placement, /Reopen NamiCut/);
      assert.equal(warnings, 1);
      await rm(file, { recursive: true });
      await rename(file + ".old", file);
    } else {
      await placement;
      assert.equal(warnings, 0);
      assert.equal((await readParts(store.directory)).version, version + 1);
    }
    assert.throws(check, /Revoked/);
    const reopened = new ProjectStore();
    reopened.enableHistory(e => { throw e; });
    await reopened.setWorkspace(root);
    await reopened.open(project.id);
    const saved = await readParts(reopened.directory);
    assert.equal(saved.version, version + 1);
    assert.equal(saved.parts[0].status, "placed");
    const ids = saved.parts[0].placed!.layoutIds;
    assert.equal(ids.length, 1);
    assert.ok(reopened.project!.layouts?.some(l => l.id === ids[0]));
    assert.equal(reopened.project!.revision, project.revision + 1);
  });
}

test("paired Library inputs, project pins and project-only corrections follow the grant", () => {
  const grants = new AgentGrants("workspace");
  const call = (role: AgentRole, library = false) => {
    const { token } = grants.issue(["p"], role, [], { library });
    return (tool: string, args: unknown) => grants.authorize("Bearer " + token,
      { workspace: "workspace", pinnedId: "p" }, "editor_" + tool, args).target;
  };
  const full = call("full"), connected = call("full", true);
  const preview = { start: 0, end: 1, revision: 0 };
  const graphic = { id: "item", digest: "version", start: 0 };
  for (const restricted of [call("viewer"), call("editor"), full]) {
    assert.throws(() => restricted("preview", { ...preview, graphic }), /cannot perform/);
    assert.throws(() => restricted("preview", { ...preview, walkthrough: {} }), /cannot perform/);
    assert.throws(() => restricted("library_get", { id: "item", projectId: "p" }), /cannot perform/);
    assert.throws(() => restricted("show_styles", {}), /cannot perform/);
    assert.throws(() => restricted("graphic_add", { ...graphic, revision: 0 }), /cannot perform/);
  }
  const command = { type: "graphicStyle" };
  for (const restricted of [call("viewer"), call("editor")]) {
    assert.throws(() => restricted("preview", { ...preview, graphicStyle: command }), /cannot perform/);
    assert.throws(() => restricted("edit", { revision: 0, command }), /cannot perform|needs Full access/);
    assert.throws(() => restricted("first_cut", { action: "prepare" }), /cannot perform/);
  }
  assert.equal(full("edit", { revision: 0, command }).projectId, "p");
  assert.equal(full("preview", { ...preview, graphicStyle: command }).projectId, "p");
  assert.equal(connected("preview", { ...preview, graphic }).projectId, "p");
  assert.equal(connected("library_get", { id: "item" }).scope, "catalogue");
  assert.equal(connected("library_get", { id: "item", projectId: "p" }).projectId, "p");
  assert.throws(() => connected("library_get", { id: "item", projectId: "other" }), /cannot perform/);
  assert.throws(() => connected("edit", { revision: 0, command: { type: "walkthrough" } }), /Unknown edit command/);
  assert.throws(() => connected("part_place", { revision: 0, partsVersion: 1, partId: "one", graphics: [graphic] }), /Check the input/);
  for (const action of ["status", "prepare", "plan", "apply"])
    assert.equal(full("first_cut", { action, revision: 0 }).projectId, "p");
});

test("reference accepts both generations of request without mixing fields", () => {
  const grants = new AgentGrants("one");
  const { token } = grants.issue(["p"], "full");
  const check = (args: object) => grants.authorize("Bearer " + token, { workspace: "one", pinnedId: "p" }, "editor_reference", args);
  assert.equal(TOOLS.filter(t => t.name === "editor_reference").length, 1);
  check({ revision: 0, saved: true });
  check({ revision: 0, assetId: "film", compareAssetId: "second" });
  check({ assetId: "film", mode: "scene" });
  check({ revision: 0, assetId: "film", mode: "style", fps: 15 });
  for (const args of [{ assetId: "film" }, { mode: "style" }, { revision: 0, fps: 1 },
    { mode: "scene", assetId: "film", exportId: "old" }, { mode: "style", assetId: "film", saved: true }])
    assert.throws(() => check(args));
});
