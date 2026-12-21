import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import { promises as fs } from "node:fs";
import path from "node:path";
import { ProjectStore } from "../packages/project-core/store";
import { ticks, type Command } from "../packages/project-core";
import { loadSourcePackage } from "../packages/motion/source-package";
import { draftPack, readPrivatePack } from "../packages/motion/private-pack";
import { applyWalkthrough, prepareWalkthrough, type Binding } from "../packages/motion/walkthrough";
import { bundledSkills, listLibrary, privatePackDirectory } from "../packages/motion/catalogue";
import { agentSkills } from "../packages/motion/agent-skills";
import { readProjectContext } from "../packages/motion/library-instructions";

test("private walkthrough draft, second recording, selective update and offline pins", async t => {
  const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "walkthrough-")));
  t.after(() => fs.rm(workspace, { force: true, recursive: true }));
  const store = new ProjectStore();
  await store.setWorkspace(workspace);
  const commit = (c: Command) => store.commit(c, store.project!.revision);
  const film = async (id: string) => {
    await store.create(id);
    await commit({ type: "import", takeId: id, assets: [{ id, takeId: id, kind: "video", hasAudio: true, duration: ticks(20),
      name: id + ".mp4", path: "media/" + id + ".mp4", width: 1920, height: 1080 }] });
    return store.project!.clips[0];
  };
  const first = await film("private-recording");
  await commit({ type: "patch", id: first.id, value: { crop: { x: .1, y: .1, width: .8, height: .8 } } });
  const input = path.join(workspace, "input");
  await fs.mkdir(input);
  const entry = path.join(input, "index.html");
  const vars = [{ id: "label", type: "string", default: "Example" }, { id: "size", type: "number", default: 52 }];
  await fs.writeFile(entry, `<html data-composition-variables='${JSON.stringify(vars)}'><body><main data-composition-id="main" data-width="1920" data-height="1080" data-duration="2"></main><script>window.__timelines={main:{seek(){}}};</script></body></html>`);
  async function add(start: number) {
    const motion = await loadSourcePackage({ projectRoot: input, entry, destination: store.directory,
      variables: { label: "Confidential figure", size: 60 }, roots: [{ id: "r", name: "r", path: input }] });
    await commit({ type: "motion", start, motion });
    return store.project!.clips.find(c => c.motionId === motion.id)!.id;
  }
  const headingClipId = await add(0), resultClipId = await add(ticks(3));
  await commit({ type: "patch", id: resultClipId, value: { rect: { x: 0, y: .015, width: 1, height: 1 } } });
  await commit({ type: "effectAdd", clipId: first.id, effect: { id: "colour", type: "colour",
    from: ticks(3), to: ticks(5), params: { saturation: 1.08 } } });
  const original = store.snapshot()!;
  const request = { revision: original.revision, spec: { name: "Demo", headingClipId, resultClipId,
    look: "Keep the evidence visible", workflow: "Wait for the click", effectId: "colour", delay: 300000 } };
  const draft = await draftPack(store, request);
  assert.equal(draft.saved, false);
  assert.doesNotMatch(JSON.stringify(draft), /Confidential|private-recording/);
  await assert.rejects(draftPack(store, { ...request, digest: "stale" }, true), /Draft changed/);
  await assert.rejects(draftPack(store, { ...request, revision: 0 }), /Project changed/);
  assert.equal((await listLibrary(workspace)).items.length, 0);
  const save = () => draftPack(store, { ...request, digest: draft.review }, true);
  const saved = await save();
  await assert.rejects(save(), /already exists/);
  assert.deepEqual(store.snapshot(), original);
  const scene = (await listLibrary(workspace, { kind: "scene" })).items[0];
  assert.equal(scene.id, saved.id);
  const info = (await readPrivatePack(workspace, saved.id)).info;
  assert.equal(info.digest, saved.digest);
  const skills = await agentSkills(workspace, bundledSkills(path.resolve("assets/skills")));
  assert.ok(skills.available.some(s => s.name === "Demo walkthrough" && s.source === "personal"));
  assert.ok(skills.available.some(s => s.name === "Pack author"));
  const second = await film("new-video");
  await commit({ type: "transcript", assetId: second.assetId!, words: ["Now", "save", "now", "compare"].map((text, i) =>
    ({ id: "w" + i, text, assetId: second.assetId!, start: ticks(i * 3 + 1), end: ticks(i * 3 + 1.4) })) });
  const p = store.snapshot()!;
  const binding: Binding = { sceneId: scene.id, digest: info.digest, clipId: second.id,
    heading: { values: { label: "A different task" }, cue: { phrase: "now save" } },
    result: { values: { label: "New measurements" }, cue: { phrase: "compare" } } };
  const scratch = path.join(workspace, "scratch");
  await fs.mkdir(scratch);
  const prepare = (heading: Binding["heading"]) => prepareWalkthrough(store, p, { ...binding, heading }, scratch);
  await assert.rejects(prepare({ ...binding.heading, cue: { phrase: "Now" } }), /ambiguous/);
  await assert.rejects(prepare({ ...binding.heading, cue: { click: true } }), /missing/);
  await assert.rejects(prepare({ ...binding.heading, values: {} }), /fresh heading/);
  const cursorPath = "input-events.json";
  await fs.writeFile(path.join(store.directory, cursorPath), JSON.stringify({ version: 2, area: { x: 0, y: 0, width: 1920, height: 1080 },
    moves: [], clicks: [{ t: ticks(9.25), x: .25, y: .3 }], keys: [] }));
  const recorded = structuredClone(p);
  recorded.takes[0].capture = { clock: "host", cursor: { path: cursorPath, version: 2, baked: true },
    sources: [{ role: "screen", assetId: second.assetId!, startOffset: ticks(.25) }] };
  const clicked = await prepareWalkthrough(store, recorded, { ...binding, result: { ...binding.result, cue: { click: true } } }, scratch);
  assert.equal(clicked.summary.placements[1].start, ticks(9.3));
  const preview = await prepare(binding.heading);
  assert.deepEqual(preview.summary.placements.map(g => g.start), [ticks(1), ticks(10.3)]);
  assert.deepEqual(store.snapshot(), p);
  await assert.rejects(applyWalkthrough(store, p.revision, binding, "invalid"), /Preview the scene/);
  const placed = await applyWalkthrough(store, p.revision, binding, preview.review);
  assert.equal(placed.revision, p.revision + 1);
  await assert.rejects(applyWalkthrough(store, p.revision, binding, preview.review), /current revision/);
  const out = store.snapshot()!;
  assert.equal(out.clips[0].crop, undefined);
  assert.equal(out.clips[0].effects![0].from, ticks(10.3));
  assert.equal(out.motions[0].parameters.label, "A different task");
  assert.equal(out.motions[0].parameters.size, 60);
  assert.equal(out.clips[2].rect.y, .015);
  await store.history("undo", out.revision);
  assert.deepEqual(store.project!.clips, p.clips);
  await store.history("redo", store.project!.revision);
  assert.deepEqual(store.project!.clips, out.clips);
  const update = { revision: store.project!.revision, spec: { headingSize: 78 }, sceneId: scene.id };
  const change = await draftPack(store, update);
  const v2 = await draftPack(store, { ...update, digest: change.review }, true);
  assert.equal(v2.version, "1.0.1");
  assert.equal(v2.scene.graphics[0].defaults.size, 78);
  assert.equal(v2.scene.graphics[1].defaults.size, 60);
  assert.equal((await readPrivatePack(workspace, saved.id)).info.digest, saved.digest);
  assert.deepEqual(store.project!.motions, out.motions);
  await commit({ type: "motionUpdate", id: placed.graphics[0].motionId, clipId: placed.graphics[0].clipId, parameters: { size: 78 } });
  assert.equal(store.project!.motions[0].parameters.label, "A different task");
  assert.deepEqual(store.project!.motions[1], out.motions[1]);
  await fs.rename(await privatePackDirectory(workspace), path.join(workspace, "offline"));
  const context = await readProjectContext(store.project!, store.directory);
  assert.equal(context.style!.text, request.spec.look);
  assert.equal(context.instructions[0].text, request.spec.workflow);
  await store.open(original.id);
  assert.deepEqual(store.snapshot(), original);
});
