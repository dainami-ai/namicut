import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { AgentSessions } from "../apps/desktop/agent-sessions";
import { PartsHelpersService } from "../apps/desktop/parts-helpers-service";
import { saveParts, readParts, type Part } from "../packages/project-core/parts";
import { ProjectStore, binary } from "../packages/project-core/store";
import { ticks, type Asset } from "../packages/project-core/index";
import { PROJECT_METHODS, TOOLS, TOOL_METHODS, WRITE_METHODS } from "../packages/mcp/tools";
import { AGENT_GUIDE } from "../packages/mcp/guide";

const S = 1_000_000;

function makePart(id: string, startSec: number, endSec: number): Part {
  return {
    id,
    from: { blockId: "tbl1", rowId: id },
    section: "Intro",
    name: `Part ${id}`,
    source: { start: startSec * S, end: endSec * S },
    diff: [],
    status: "waiting",
    notes: [],
    picks: [],
    graphics: [],
  };
}

test("AgentSessions.stopProject stops every session pinned to one project and leaves others alone", () => {
  const agents = new AgentSessions();
  const h1 = agents.touch("h1", "Helper 1");
  const h2 = agents.touch("h2", "Helper 2");
  const other = agents.touch("other", "Other");
  agents.pin(h1, "P1");
  agents.pin(h2, "P1");
  agents.pin(other, "P2");
  agents.noteWrite(h1, "P1");
  agents.noteWrite(other, "P2");

  const stopped = agents.stopProject("P1");
  assert.deepEqual(stopped.sort(), ["h1", "h2"]);
  assert.equal(agents.writer("P1"), undefined);
  assert.throws(() => agents.touch("h1", "Helper 1"), /Stopped by the user/);
  assert.throws(() => agents.touch("h2", "Helper 2"), /Stopped by the user/);
  // Project P2 stays untouched.
  assert.equal(agents.writer("P2")?.id, "other");
  assert.doesNotThrow(() => agents.touch("other", "Other"));
});

test("PartsHelpersService: 4 parallel helpers write without lock errors; stale write refused and retried", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-p5-parallel-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  const proj = (await store.create("Parallel test"))!;
  await saveParts(
    store.directory,
    {
      film: "film-1",
      parts: [makePart("r1", 0, 10), makePart("r2", 10, 20), makePart("r3", 20, 30), makePart("r4", 30, 40)],
    },
    0,
  );

  const events: any[] = [];
  const svc = new PartsHelpersService({
    emit: (e) => events.push(e),
    stopProjectSessions: () => [],
    activeProjectHelpers: () => [],
    loadLibraryGraphic: async () => { throw new Error("unused"); },
    readProjectContext: async () => ({ projectId: proj.id, revision: proj.revision, instructions: [], materials: [], requirements: [] }),
    prepareMotion: async (m) => m,
  });

  // All 4 helpers read version 1 and attempt to write concurrently.
  const initial = await svc.read(store);
  assert.equal(initial.version, 1);

  let staleConflicts = 0;
  async function helperWrite(partId: string, helper: string, note: string) {
    let version = initial.version;
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        return await svc.write(
          store,
          { version, ops: [{ op: "update", id: partId, status: "working", helper, notes: [note] }] },
          helper,
        );
      } catch (e: any) {
        if (/Parts changed/.test(String(e))) {
          staleConflicts++;
          version = (await svc.read(store)).version;
          continue;
        }
        throw e;
      }
    }
    throw new Error("Exhausted retries");
  }

  const results = await Promise.all([
    helperWrite("r1", "Helper 1", "Pick A"),
    helperWrite("r2", "Helper 2", "Pick B"),
    helperWrite("r3", "Helper 3", "Pick C"),
    helperWrite("r4", "Helper 4", "Pick D"),
  ]);

  assert.equal(results.length, 4);
  assert.ok(staleConflicts >= 3, `Expected at least 3 stale version conflicts from 4 concurrent writes, got ${staleConflicts}`);
  const final = await readParts(store.directory);
  assert.equal(final.version, 5);
  assert.deepEqual(
    final.parts.map((p) => [p.id, p.status, p.helper, p.notes[0]]),
    [
      ["r1", "working", "Helper 1", "Pick A"],
      ["r2", "working", "Helper 2", "Pick B"],
      ["r3", "working", "Helper 3", "Pick C"],
      ["r4", "working", "Helper 4", "Pick D"],
    ],
  );
});

test("PartsHelpersService: place commits pick + zoom + graphic + sound + screenLook in 1 undo step, and Stop halts writes/placements", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-p5-place-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  const proj = (await store.create("Lead place test"))!;

  // Create a real tiny WAV file inside the project to simulate a pinned style sound.
  const wavPath = path.join(store.directory, "pop.wav");
  execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=880:duration=0.3", wavPath]);

  const film: Asset = { id: "film-1", name: "film.mp4", path: "media/film.mp4", duration: ticks(60), kind: "video", width: 1920, height: 1080, hasAudio: true };
  const mat: Asset = { id: "mat-1", name: "styles.mov", path: "media/styles.mov", duration: ticks(120), kind: "video", width: 2560, height: 1440, hasAudio: false };
  let p = await store.commit({ type: "import", assets: [film], insert: true }, proj.revision);
  p = await store.commit({ type: "import", assets: [mat], insert: false }, p.revision);
  await saveParts(
    store.directory,
    {
      film: film.id,
      parts: [
        {
          ...makePart("r1", 5, 15),
          picks: [{ assetId: mat.id, in: 20 * S, out: 40 * S, crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, zoom: 1.5, note: "crop to preview" }],
        },
      ],
    },
    0,
  );

  const agents = new AgentSessions();
  const lead = agents.touch("lead", "Lead");
  agents.pin(lead, proj.id);

  const svc = new PartsHelpersService({
    emit: () => {},
    stopProjectSessions: (id) => agents.stopProject(id),
    activeProjectHelpers: () => [],
    loadLibraryGraphic: async () => ({
      item: { name: "Tag pop" },
      motion: {
        id: "mot-lib-1",
        name: "Tag pop",
        engine: "hyperframes/1",
        revision: 1,
        source: "<div data-composition-id='c' data-width='1920' data-height='1080' data-duration='3'></div>",
        duration: ticks(3),
        parameters: { label: "4M" },
      },
    }),
    readProjectContext: async () => ({
      projectId: proj.id,
      revision: p.revision,
      style: {
        pin: { ref: { itemId: "sample-style", version: "1.0.0" }, name: "Sample Style" },
        parts: {
          screenLook: {
            schema: "namicut.screen-look/1",
            apply: { layoutStyle: { auto: true, padding: 0.022, cameraShape: "rounded", cameraSize: 1.2 } },
          },
        },
        sounds: [{ id: "pop", path: "pop.wav", seconds: 0.3 }],
      },
      instructions: [],
      materials: [],
      requirements: [],
    }),
    prepareMotion: async (m, params) => ({ ...m, parameters: { ...m.parameters, ...(params || {}) } }),
  });

  const revBefore = store.project!.revision;
  const placed = await svc.place(
    store,
    {
      partId: "r1",
      graphics: [{ libraryId: "tag-pop", parameters: { label: "Four million" } }],
      sounds: [{ styleSound: "pop", gain: 0.7 }],
      screenLook: true,
    },
    revBefore,
  );

  assert.equal(placed.revision, revBefore + 1, "one revision bump");
  assert.equal(placed.placed.clipIds.length, 1);
  assert.equal(placed.placed.zoomIds.length, 1);
  assert.equal(placed.placed.motionIds.length, 1);
  assert.equal(placed.placed.soundClipIds.length, 1);
  assert.equal(placed.placed.screenLookApplied, true);

  const afterParts = await readParts(store.directory);
  assert.equal(afterParts.parts[0].status, "placed");
  assert.deepEqual(afterParts.parts[0].graphics, placed.placed.motionIds);

  // Single undo restores everything.
  const undone = await store.history("undo", placed.revision);
  assert.equal(undone.clips.length, 1);
  assert.equal(undone.clips[0].trackId, "video");
  assert.equal(undone.motions.length, 0);
  assert.equal(undone.zooms?.length ?? 0, 0);

  // Stop halts both connected sessions and new writes/placements until resumed.
  const stopRes = svc.stop(proj.id);
  assert.deepEqual(stopRes.stoppedSessions, ["lead"]);
  await assert.rejects(
    svc.write(store, { version: afterParts.version, ops: [{ op: "update", id: "r1", status: "working" }] }),
    /Stopped by the user/,
  );
  await assert.rejects(
    svc.place(store, { partId: "r1" }, undone.revision),
    /Stopped by the user/,
  );

  // Resume clears the project stop flag.
  svc.resume(proj.id);
  const w = await svc.write(store, { version: afterParts.version, ops: [{ op: "update", id: "r1", status: "working" }] });
  assert.equal(w.version, afterParts.version + 1);
});

test("PartsHelpersService: read on an old project without parts writes nothing", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-p5-empty-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  const proj = (await store.create("Old project"))!;
  const svc = new PartsHelpersService({
    emit: () => {},
    stopProjectSessions: () => [],
    activeProjectHelpers: () => [],
    loadLibraryGraphic: async () => { throw new Error("unused"); },
    readProjectContext: async () => ({ projectId: proj.id, revision: proj.revision, instructions: [], materials: [], requirements: [] }),
    prepareMotion: async (m) => m,
  });
  const view = await svc.read(store);
  assert.equal(view.version, 0);
  assert.equal(view.parts.length, 0);
  assert.equal(view.stopped, false);
  assert.equal(view.summary.total, 0);
});

test("parts tools: read and write have no edit lock; part_place is lead-only with edit lock; guide documents parallel flow", () => {
  assert.equal(TOOL_METHODS.editor_parts_read, "partsRead");
  assert.equal(TOOL_METHODS.editor_parts_write, "partsWrite");
  assert.equal(TOOL_METHODS.editor_part_place, "partPlace");

  for (const m of ["partsRead", "partsWrite"]) {
    assert.ok(PROJECT_METHODS.has(m), m);
    assert.ok(!WRITE_METHODS.has(m), `${m} must not take the edit lock`);
  }
  assert.ok(PROJECT_METHODS.has("partPlace"));
  assert.ok(WRITE_METHODS.has("partPlace"), "partPlace must take the lead edit lock");

  const readTool = TOOLS.find((t) => t.name === "editor_parts_read")!;
  const writeTool = TOOLS.find((t) => t.name === "editor_parts_write")!;
  const placeTool = TOOLS.find((t) => t.name === "editor_part_place")!;
  assert.ok(readTool && writeTool && placeTool);
  assert.ok(!(writeTool.inputSchema as any).properties.summary, "lock-free helper write takes no timeline summary");
  assert.ok((placeTool.inputSchema as any).properties.summary, "lead placement takes a summary");
  assert.match(writeTool.description, /no edit lock/i);
  assert.match(placeTool.description, /one undoable step/i);

  assert.match(AGENT_GUIDE, /Edit from Page/i);
  assert.match(AGENT_GUIDE, /editor_parts_write/);
  assert.match(AGENT_GUIDE, /editor_part_place/);
  assert.match(AGENT_GUIDE, /NAMICUT_SESSION/);
  assert.match(AGENT_GUIDE, /audition/i);
  assert.match(AGENT_GUIDE, /default/i);
  assert.match(AGENT_GUIDE, /Review note/i);
});

test("PartsHelpersService: placing a part again replaces its earlier placement in one undo step (redo after review)", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-p5-replace-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  const proj = (await store.create("Re-place test"))!;
  const film: Asset = { id: "film-1", name: "film.mp4", path: "media/film.mp4", duration: ticks(60), kind: "video", width: 1920, height: 1080, hasAudio: true };
  const mat: Asset = { id: "mat-1", name: "styles.mov", path: "media/styles.mov", duration: ticks(120), kind: "video", width: 2560, height: 1440, hasAudio: false };
  let p = await store.commit({ type: "import", assets: [film], insert: true }, proj.revision);
  p = await store.commit({ type: "import", assets: [mat], insert: false }, p.revision);
  await saveParts(store.directory, { film: film.id, parts: [{ ...makePart("r1", 5, 15), picks: [{ assetId: mat.id, in: 20 * S, out: 40 * S, zoom: 1.5 }] }] }, 0);
  const svc = new PartsHelpersService({
    emit: () => {},
    stopProjectSessions: () => [],
    activeProjectHelpers: () => [],
    loadLibraryGraphic: async (_,id) => ({
      item: { name: "Tag pop" },
      motion: { id: "mot-lib-1", name: "Tag pop", engine: "hyperframes/1", revision: 1, source: "<div data-composition-id='c' data-width='1920' data-height='1080' data-duration='3'></div>", duration: ticks(3), parameters: {},
        ...(id==="tag-audio" ? {
          package:{id:"tag-audio",entry:"tag.html",originalEntry:"tag.html",originalRoot:root,variables:[],scripts:{},
            files:[{path:"a.wav",hash:"0".repeat(64),bytes:44}]},
          media:[{id:"a",path:"a.wav",start:0,in:0,duration:ticks(3),rate:1,volume:1,hasAudio:true}]} : {}) },
    }),
    readProjectContext: async () => ({ projectId: proj.id, revision: p.revision, style: null, instructions: [], materials: [], requirements: [] }),
    prepareMotion: async (m) => m,
  });

  const first = await svc.place(store, { partId: "r1", graphics: [{ libraryId: "tag-pop", duration: ticks(5) }] }, store.project!.revision);
  // A standalone animation holds its last frame for the rest of the requested time.
  assert.equal(store.project!.clips.find(c=>c.motionId===first.placed.motionIds[0])?.duration,ticks(5));
  assert.equal(store.project!.motions.find(m=>m.id===first.placed.motionIds[0])?.duration,ticks(5));
  assert.equal((first as any).fitted?.length ?? 0,0);
  const afterFirst = store.project!;
  const firstParts = await readParts(store.directory);
  for (const id of first.placed.clipIds) assert.ok(firstParts.parts[0].placed?.clipIds.includes(id), "the part remembers what it placed");

  // A review note asks for a different moment: place again with a new pick. No "zooms cannot overlap" error.
  const second = await svc.place(store, { partId: "r1", picks: [{ assetId: mat.id, in: 50 * S, out: 70 * S, zoom: 1.3 }], graphics: [{ libraryId: "tag-audio",duration:ticks(5) }] }, afterFirst.revision);
  // A graphic with embedded audio must still report a shorter placement.
  assert.equal(store.project!.clips.find(c=>c.motionId===second.placed.motionIds[0])?.duration,ticks(3));
  assert.match((second as any).fitted?.[0] ?? "", /5\.0 s asked, 3\.0 s used/);
  const now = store.project!;
  assert.equal(second.revision, afterFirst.revision + 1, "one revision bump");
  const matClips = now.clips.filter((c) => c.assetId === mat.id);
  assert.equal(matClips.length, 1, "the earlier pick clip is gone");
  assert.equal(matClips[0].in, 50 * S);
  assert.equal(now.zooms?.length, 1, "one zoom, not two");
  assert.equal(now.motions.length, 1, "the earlier graphic is replaced");
  assert.ok(!now.clips.some((c) => first.placed.clipIds.includes(c.id) || first.placed.motionIds.includes(c.motionId!)));
  const secondParts = await readParts(store.directory);
  for (const id of second.placed.clipIds) assert.ok(secondParts.parts[0].placed?.clipIds.includes(id));

  // One undo brings back exactly the first placement.
  const undone = await store.history("undo", now.revision);
  assert.equal(JSON.stringify(undone.clips), JSON.stringify(afterFirst.clips));
  assert.equal(JSON.stringify(undone.zooms), JSON.stringify(afterFirst.zooms));
  assert.equal(undone.motions.length, 1);

  // After that undo the first placement is back. Placing again still replaces it (no zoom clash).
  const third = await svc.place(store, { partId: "r1", picks: [{ assetId: mat.id, in: 80 * S, out: 95 * S, zoom: 1.2 }] }, undone.revision);
  const fin = store.project!;
  assert.equal(third.revision, undone.revision + 1);
  assert.equal(fin.clips.filter((c) => c.assetId === mat.id).length, 1);
  assert.equal(fin.zooms?.length, 1);
  assert.equal(fin.motions.length, 0, "the earlier graphic is removed when the new placement has none");
});

test("revoking a queued proposal or placement leaves both parts and timeline untouched", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-guarded-parts-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  const project = (await store.create("Scoped"))!;
  const parts = await saveParts(store.directory, { film: null, parts: [makePart("a", 0, 2)] }, 0);
  const svc = new PartsHelpersService({
    emit: () => assert.fail("Unexpected save"),
    stopProjectSessions: () => [], activeProjectHelpers: () => [],
    loadLibraryGraphic: async () => { throw new Error("unused"); },
    readProjectContext: async () => { throw new Error("unused"); },
    prepareMotion: async m => m,
  });
  let active = true;
  const check = () => { if (!active) throw new Error("Revoked"); };
  const pending = svc.write(store, { version: parts.version, ops: [{ op: "update", id: "a", status: "working" }] }, "Helper", check);
  active = false;
  await assert.rejects(pending, /Revoked/);
  active = true;
  const position = { partId: "a", layout: { kind: "screen" as const, start: 0, duration: S } };
  const place = svc.place(store, position, project.revision, { version: parts.version, check });
  active = false;
  await assert.rejects(place, /Revoked/);
  assert.equal(store.project!.revision, project.revision);
  assert.deepEqual(await readParts(store.directory), parts);
});
