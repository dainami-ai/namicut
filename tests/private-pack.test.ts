import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import { promises as fs } from "node:fs";
import path from "node:path";
import { graphicPreferences } from "../packages/motion/style-prefs";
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
  const rules = { heading: "phrase", result: "phrase", requires: ["both previews", "measurement"] } as const;
  const spec = { name: "Demo", rules: { ...rules, requires: [...rules.requires] },
    look: "Keep the evidence visible", workflow: "Wait for the click", effectId: "colour", delay: 300000 };
  await assert.rejects(draftPack(store, { revision: store.project!.revision, spec }), /outside the canvas/);
  await commit({ type: "patch", id: resultClipId, value: { rect: { x: 0, y: .015, width: .97, height: .97 } } });
  const original = store.snapshot()!;
  const request = { revision: original.revision, spec };
  await assert.rejects(draftPack(store, { ...request, spec: { ...spec, rules: undefined } }), /rules.heading/);
  await assert.rejects(draftPack(store, { ...request, spec: { ...spec, rules: { ...spec.rules, requires: ["a","A"] } } }), /once/);
  await assert.rejects(draftPack(store, { ...request, spec: { ...spec, headingClipId } }), /separate/);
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
  assert.deepEqual(info.scene.rules, rules);
  assert.deepEqual(info.fields[0].inputs, [{ key: "label", type: "string" }]);
  const skills = await agentSkills(workspace, bundledSkills(path.resolve("assets/skills")));
  assert.ok(skills.available.some(s => s.name === "Demo walkthrough" && s.source === "personal" && s.sceneId === scene.id));
  assert.ok(skills.available.some(s => s.name === "Pack author"));
  const second = await film("new-video");
  await commit({ type: "transcript", assetId: second.assetId!, words: ["Now", "save", "now", "compare"].map((text, i) =>
    ({ id: "w" + i, text, assetId: second.assetId!, start: ticks(i * 3 + 1), end: ticks(i * 3 + 1.4) })) });
  const p = store.snapshot()!;
  const proof = (time: number) => rules.requires.map(name => ({ name, at: ticks(time) }));
  const binding: Binding = { sceneId: scene.id, digest: info.digest, intent: "apply", evidence: proof(10.1),
    heading: { values: { label: "A different task" }, cue: { phrase: "now save" } },
    result: { values: { label: "New measurements" }, cue: { phrase: "compare" } } };
  const scratch = path.join(workspace, "scratch");
  await fs.mkdir(scratch);
  const prepare = (heading: Binding["heading"]) => prepareWalkthrough(store, p, { ...binding, heading }, scratch);
  await assert.rejects(prepare({ ...binding.heading, cue: { phrase: "Now" } }), /ambiguous/);
  await assert.rejects(prepare({ ...binding.heading, cue: { click: true } }), /unique phrase/);
  await assert.rejects(prepare({ ...binding.heading, values: {} }), /fresh heading/);
  await assert.rejects(prepareWalkthrough(store, { ...p, clips: [...p.clips, { ...second, id: "second" }] }, binding, scratch), /one visible/);
  for (const evidence of [undefined, proof(10.31), proof(9.99), proof(10).slice(1), [proof(10)[0],proof(10)[0]]])
    await assert.rejects(prepareWalkthrough(store, p, { ...binding, evidence }, scratch), /observation/);
  const only = { ...binding, intent: undefined };
  assert.equal((await prepareWalkthrough(store, p, only, scratch)).review, undefined);
  await assert.rejects(applyWalkthrough(store, p.revision, only, "anything"), /Preview only/);
  const cursorPath = "input-events.json";
  await fs.writeFile(path.join(store.directory, cursorPath), JSON.stringify({ version: 2, area: { x: 0, y: 0, width: 1920, height: 1080 },
    moves: [], clicks: [{ t: ticks(9.25), x: .25, y: .3 }], keys: [] }));
  const recorded = structuredClone(p);
  recorded.takes[0].capture = { clock: "host", cursor: { path: cursorPath, version: 2, baked: true },
    sources: [{ role: "screen", assetId: second.assetId!, startOffset: ticks(.25) }] };
  const other = { revision: p.revision, spec: { rules: { ...spec.rules, heading: "speechStart" as const, result: "click" as const } }, sceneId: scene.id };
  const proposal = await draftPack(store, other);
  const automatic = await draftPack(store, { ...other, digest: proposal.review }, true);
  const auto: Binding = { sceneId: automatic.id, digest: automatic.digest,
    heading: { values: binding.heading.values }, result: { values: binding.result.values }, evidence: proof(9.1) };
  const run = () => prepareWalkthrough(store, recorded, auto, scratch);
  await assert.rejects(prepareWalkthrough(store, p, auto, scratch), /missing/);
  await assert.rejects(prepareWalkthrough(store, recorded, { ...auto, heading: binding.heading }, scratch), /Omit/);
  recorded.transcript[0].timingUncertain = true;
  await assert.rejects(run(), /Uncertain/);
  const speech = recorded.assets.find(a => a.id === second.assetId)!;
  speech.speech = { method: "silero-vad", version: 1, duration: ticks(20), quiet: [], activity: [{ start: ticks(.5), end: ticks(2) }] };
  await assert.rejects(run(), /disagree/);
  speech.speech.activity[0].start = ticks(.98);
  const clicked = await run();
  assert.equal(clicked.summary.placements[0].start, ticks(.98));
  const track = JSON.parse(await fs.readFile(path.join(store.directory, cursorPath), "utf8"));
  track.clicks.push({ ...track.clicks[0], t: ticks(11.25) });
  await fs.writeFile(path.join(store.directory, cursorPath), JSON.stringify(track));
  await assert.rejects(run(), /ambiguous/);
  assert.equal(clicked.summary.placements[1].start, ticks(9.3));
  const preview = await prepare(binding.heading);
  assert.deepEqual(preview.summary.placements.map(g => g.start), [ticks(1), ticks(10.3)]);
  assert.deepEqual(store.snapshot(), p);
  await assert.rejects(applyWalkthrough(store, p.revision, binding, "invalid"), /Preview the scene/);
  assert.ok(preview.review);
  await assert.rejects(applyWalkthrough(store, p.revision, binding, preview.review, "another-session"), /changed/);
  await assert.rejects(applyWalkthrough(store, p.revision, { ...binding, evidence: proof(10.2) }, preview.review), /changed/);
  // A preference saved after preview must never change what gets committed under that review.
  const example = structuredClone(preview.project);
  const pin = example.library!.style!;
  example.motions[0].parameters.size = 81;
  const taste = await graphicPreferences(workspace, pin, {
    action: "remember", userSaid: "Remember this size for future demos", keys: ["size"], clipId: example.clips.find(c => c.motionId === example.motions[0].id)!.id,
    revision: example.revision, expectedDigest: (await graphicPreferences(workspace, pin)).digest,
  }, () => example);
  await assert.rejects(applyWalkthrough(store, p.revision, binding, preview.review), /changed/);
  const fresh = await prepare(binding.heading);
  assert.equal(fresh.project.motions[0].parameters.size, 81);
  assert.equal(fresh.project.motions[1].parameters.size, 60);
  assert.equal(fresh.project.motions[0].parameters.label, "A different task");
  const existing = await prepareWalkthrough(store, { ...p, library: { style: pin } }, binding, scratch);
  assert.equal(existing.project.motions[0].parameters.size, 60);
  await graphicPreferences(workspace, pin, {
    action: "forget", userSaid: "Forget the saved size", signature: taste.defaults[0].signature, expectedDigest: taste.digest, revision: example.revision,
  }, () => example);
  const reordered = Object.fromEntries(Object.entries(binding).reverse()) as Binding;
  const placed = await applyWalkthrough(store, p.revision, reordered, preview.review);
  assert.equal(placed.revision, p.revision + 1);
  await assert.rejects(applyWalkthrough(store, p.revision, binding, preview.review), /current revision/);
  const out = store.snapshot()!;
  assert.ok(out.motions.every(m => !("checkWalkthroughText" in m)));
  assert.equal(out.clips[0].crop, undefined);
  assert.equal(out.clips[0].effects![0].from, ticks(10.3));
  assert.equal(out.motions[0].parameters.label, "A different task");
  assert.equal(out.motions[0].parameters.size, 60);
  assert.equal(out.clips[2].rect.y, .015);
  await store.history("undo", out.revision);
  assert.deepEqual(store.project!.clips, p.clips);
  await store.history("redo", store.project!.revision);
  assert.deepEqual(store.project!.clips, out.clips);
  const update = { revision: store.project!.revision, spec: { headingSize: 78 }, sceneId: automatic.id };
  const change = await draftPack(store, update);
  const v2 = await draftPack(store, { ...update, digest: change.review }, true);
  assert.equal(v2.version, "1.0.2");
  assert.deepEqual(v2.scene.rules, other.spec.rules);
  assert.equal(v2.scene.graphics[0].defaults.size, 78);
  assert.equal(v2.scene.graphics[1].defaults.size, 60);
  assert.equal((await readPrivatePack(workspace, saved.id)).info.digest, saved.digest);
  assert.deepEqual(store.project!.motions, out.motions);
  await commit({ type: "motionUpdate", id: placed.graphics[0].motionId, clipId: placed.graphics[0].clipId, parameters: { size: 78 } });
  assert.equal(store.project!.motions[0].parameters.label, "A different task");
  assert.deepEqual(store.project!.motions[1], out.motions[1]);
  const rule = { ...spec.rules, result: "visual" as const };
  const revise = (rules: typeof rule) => ({ revision: store.project!.revision, sceneId: v2.id, spec: { rules } });
  await assert.rejects(draftPack(store, revise(rule)), /rules.triggers.result/);
  const repeated = { ...rule, triggers: { result: "measurement" } };
  await assert.rejects(draftPack(store, revise(repeated)), /separately/);
  const visualRule = { ...rule, triggers: { result: "Press Compare" } };
  const visual = revise(visualRule);
  const visualDraft = await draftPack(store, visual);
  const issued = await draftPack(store, { ...visual, digest: visualDraft.review }, true);
  const reread = await readPrivatePack(workspace, issued.id);
  assert.equal(reread.info.digest, issued.digest);
  assert.match(reread.info.timing!, /Press Compare/);
  assert.equal(reread.info.fallback, "stop");
  const retimed = await draftPack(store, { revision: store.project!.revision, sceneId: issued.id, spec: { delay: 210000 } });
  assert.match(retimed.timing!, /210000 µs once/);
  assert.doesNotMatch(retimed.workflow, /## Visual timing/);
  assert.deepEqual(retimed.scene.rules, visualRule);
  // Simulate an existing Stage 3 collection whose scene predates automatic cues.
  const packs = await privatePackDirectory(workspace);
  const oldPath = path.join(packs, scene.id.split(":")[1], "scene.json");
  const legacy = JSON.parse(await fs.readFile(oldPath, "utf8"));
  delete legacy.rules;
  await fs.writeFile(oldPath, JSON.stringify(legacy, null, 2));
  const old = await readPrivatePack(workspace, scene.id);
  assert.equal(old.info.scene.rules, undefined);
  const explicit = await prepareWalkthrough(store, p, { ...only, evidence: undefined, digest: old.info.digest }, scratch);
  assert.equal(explicit.summary.placements[0].start, ticks(1));
  await fs.rename(packs, path.join(workspace, "offline"));
  const context = await readProjectContext(store.project!, store.directory);
  assert.equal(context.style!.text, request.spec.look);
  assert.equal(context.instructions[0].text, request.spec.workflow);
  await store.open(original.id);
  assert.deepEqual(store.snapshot(), original);
});
