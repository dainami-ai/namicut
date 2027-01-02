import { operationScope } from "../packages/project-core/operation-scope";
import { authorPack } from "../packages/motion/author-style";
import { encodeCommunityArchive, installCommunity } from "../packages/motion/community";
import { grantInstructionDestination } from "../packages/motion/write-folder";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import { promises as fs } from "node:fs";
import path from "node:path";
import { graphicPreferences, styleLessons } from "../packages/motion/style-prefs";
import { ProjectStore, publishNewDirectory } from "../packages/project-core/store";
import { ticks, type Command } from "../packages/project-core";
import { loadSourcePackage, pinProjectImages } from "../packages/motion/source-package";
import { draftPack, readPrivatePack } from "../packages/motion/private-pack";
import { applyWalkthrough, prepareWalkthrough, type Binding } from "../packages/motion/walkthrough";
import { bundledSkills, listLibrary, privatePackDirectory } from "../packages/motion/catalogue";
import { agentSkills } from "../packages/motion/agent-skills";
import { packInstruction, packSource } from "../packages/motion/style-pack";
import { pinLibraryStyle, readLibraryStyle, loadLibraryGraphic } from "../packages/motion/library-items";
import { agentContext, readProjectContext } from "../packages/motion/library-instructions";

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
  const vars = [{ id: "accent", type: "color", default: "#aa0000" }, { id: "label", type: "string", default: "Example" }, { id: "size", type: "number", default: 52 }];
  await fs.writeFile(entry, `<html data-composition-variables='${JSON.stringify(vars)}'><body><main data-composition-id="main" data-width="1920" data-height="1080" data-duration="2"></main><script>window.__timelines={main:{seek(){}}};</script></body></html>`);
  async function add(start: number) {
    const motion = await loadSourcePackage({ projectRoot: input, entry, destination: store.directory,
      variables: { accent: "#0088cc", label: "Confidential figure", size: 60 }, roots: [{ id: "r", name: "r", path: input }] });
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
  await assert.rejects(prepareWalkthrough(store, p, { ...binding, sameFields: ["label"] }, scratch), /identical/);
  await assert.rejects(prepareWalkthrough(store, p, { ...binding, sameFields: ["absent"] }, scratch), /shared replacement/);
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
  // A different style can carry this exact walkthrough without adopting its look.
  const nativeStyle = scene.id.replace(/:demo$/, ":look");
  const native = await readLibraryStyle(workspace,nativeStyle);
  assert.equal(native.pack!.entry, scene.id.replace(/:demo$/, ":walkthrough"));
  const nativePin = await pinLibraryStyle(workspace,nativeStyle,store.directory,{expectedDigest:native.digest});
  const kit = path.join(packs, "film");
  await fs.mkdir(kit);
  const put = (name: string, body: unknown) => fs.writeFile(path.join(kit, name),
    typeof body === "string" ? body : JSON.stringify(body));
  const version = "1.0.0", id = "private:film:night";
  const style = { schema: "namicut.style/1", id: "night", name: "Night", version, guide: "LOOK.md",
    entryInstruction: "start", instructions: ["start", "detail"], scenes: [scene.id.slice("private:".length)] };
  await put("collection.json", { schema: "namicut.collection/1", id: "film", items:
    ["night","start","detail"].map(key => ({ id:key, version, kind:key==="night"?"style":"instruction", manifest:key+".json" })) });
  await put("LOOK.md", "Night look");
  await put("start.md", "Choose one sequence.");
  await put("detail.md", "A private topic");
  await put("reference.mp4", "example bytes");
  await put("unlisted.md", "NOT SHARED");
  for (const key of ["start","detail"]) await put(key+".json", { schema:"namicut.instruction/1", id:key,
    name:key, version, entry:key+".md", materials:key==="detail"?[{path:"reference.mp4",role:"video"}]:[] });
  await put("night.json", {...style,entryInstruction:"missing"});
  await assert.rejects(readLibraryStyle(workspace,id), /entry/);
  await put("night.json", {...style,graphics:["private:other:thing"]});
  await assert.rejects(readLibraryStyle(workspace,id), /same library/);
  await put("night.json", style);
  const nightPreview = await readLibraryStyle(workspace,id);
  await assert.rejects(pinLibraryStyle(workspace,id,store.directory), /styleDigest/);
  await put("detail.md", "Changed since preview");
  await assert.rejects(pinLibraryStyle(workspace,id,store.directory,{expectedDigest:nightPreview.digest}), /styleDigest/);
  await put("detail.md", "A private topic");
  const nightPin = await pinLibraryStyle(workspace,id,store.directory,{expectedDigest:nightPreview.digest});
  assert.equal(nightPin.ref.digest, nightPreview.digest);
  assert(!JSON.stringify(nightPin).includes("unlisted"));
  const previous = store.snapshot()!;
  await commit({type:"guidanceSelect", style:nightPin});
  await store.history("undo", store.project!.revision);
  assert.deepEqual(store.project!.library, previous.library);
  await store.history("redo", store.project!.revision);
  await store.open(original.id);
  await store.open(previous.id);
  const reopened = store.snapshot()!;
  assert.deepEqual(reopened.library!.instructions, previous.library!.instructions);
  assert.deepEqual(reopened.library!.style, nightPin);
  // A new selection of the same pack inherits the rule. Older snapshots and the source stay unchanged.
  const lesson = { key:"comparison", phase:"plan" as const, when:"Comparing photo sizes", use:"Hold both sizes.",
    componentId:scene.id, referenceId:"private:film:detail", example:"reference.mp4" };
  const prefs = { action:"remember" as const, userSaid:"Use this for future videos", revision:reopened.revision,
    expectedDigest:(await styleLessons(workspace,nightPin)).digest, rule:lesson };
  const savedRule = await styleLessons(workspace,reopened.library!.style!,prefs,()=>reopened,store.directory);
  const later = await pinLibraryStyle(workspace,id,store.directory,{expectedDigest:nightPreview.digest});
  assert.deepEqual(later.lessons,[lesson]);
  assert.equal(later.ref.digest,nightPin.ref.digest);
  assert(!nightPin.lessons && !reopened.library!.style!.lessons);
  const oldPath = path.join(packs, scene.id.split(":")[1], "scene.json");
  const originalScene = await fs.readFile(oldPath, "utf8");
  const legacy = JSON.parse(originalScene);
  delete legacy.rules;
  await fs.writeFile(oldPath, JSON.stringify(legacy, null, 2));
  const old = await readPrivatePack(workspace, scene.id);
  assert.equal(old.info.scene.rules, undefined);
  const explicit = await prepareWalkthrough(store, p, { ...only, evidence: undefined, digest: old.info.digest }, scratch);
  assert.equal(explicit.summary.placements[0].start, ticks(1));
  await fs.rename(packs, path.join(workspace, "offline"));
  const context = await readProjectContext(store.project!, store.directory);
  assert.equal(context.style!.text, "Night look");
  assert.equal(context.pack!.direction.text, "Choose one sequence.");
  const laterContext = await readProjectContext({...reopened,library:{style:later}},store.directory);
  for (const phase of ["plan","review",undefined])
    assert.deepEqual(agentContext(laterContext,nightPin.ref.digest,phase).style!.pin.lessons,[lesson]);
  assert(!agentContext(laterContext,nightPin.ref.digest,"source").style!.pin.lessons);
  const followup = agentContext(context, nightPin.ref.digest);
  assert.doesNotMatch(JSON.stringify(followup), /Choose one sequence|Night look/);
  assert.deepEqual(followup.instructions,context.instructions);
  assert.match(JSON.stringify(agentContext(context,nativePin.ref.digest)), /Choose one sequence/);
  assert(!agentContext(await readProjectContext(p,store.directory),nightPin.ref.digest).pack);
  assert.doesNotMatch(JSON.stringify(context), /A private topic|reference.mp4|unlisted/);
  const topic = await packInstruction(store.directory,nightPin,"private:film:detail");
  assert.equal(topic.text,"A private topic");
  const video = topic.files.find(f=>f.role==="video")!;
  assert.equal(await fs.readFile(path.join(store.directory,video.path),"utf8"),"example bytes");
  const source = await packSource(store.directory,nightPin,scene.id);
  assert.equal((await readPrivatePack(workspace, scene.id, source!.root.path)).info.digest, info.digest);
  const graphic = await loadLibraryGraphic(workspace, scene.id.replace(/:demo$/,":result"), scratch, nightPin, store.directory);
  assert.equal(graphic.motion.templateVersion,version);
  const nativeOffline = await prepareWalkthrough(store, {...p,library:{style:nativePin}}, binding, scratch);
  assert.equal(nativeOffline.project.library!.style!.ref.digest,native.digest);
  assert.equal(nativeOffline.project.motions.length,2);
  const offline = await prepareWalkthrough(store, {...p,library:reopened.library}, binding, scratch);
  assert.equal(offline.project.motions.length,2);
  assert.deepEqual(offline.project.library,reopened.library);
  await fs.writeFile(path.join(store.directory,video.path),"example bytex");
  await assert.rejects(packInstruction(store.directory,nightPin,"private:film:detail"), /changed/);
  await assert.rejects(styleLessons(workspace,reopened.library!.style!,
    {...prefs,action:"replace",expectedDigest:savedRule.digest},()=>reopened,store.directory), /changed/);
  assert.equal((await readProjectContext(reopened,store.directory)).pack!.direction.text, "Choose one sequence.");
  await assert.rejects(readProjectContext(reopened,store.directory,true), /Pinned style file changed/);
  assert.equal((await readProjectContext(previous,store.directory)).style!.text, request.spec.look);
  assert.equal(context.instructions[0].text, request.spec.workflow);
  await store.open(original.id);
  assert.deepEqual(store.snapshot(), original);
  await fs.rename(path.join(workspace, "offline"),packs);
  await fs.writeFile(oldPath, originalScene);

  // Save the reusable source, without the project's replacement copy.
  const recipe = {name:"Explainers", purpose:"Weekly science roundups", look:"Bold type", workflow:"Use the scene when the viewer needs the whole sequence.",
    components:[{clipId:headingClipId,kind:"scene" as const,name:"Context",when:"Introduce the tool"},
      {clipId:resultClipId,kind:"transition" as const,name:"Change",when:"Switch views"}]};
  const create = (options: typeof recipe & {previousStyleId?:string}, digest?:string) =>
    authorPack(store,{revision:original.revision,spec:options,digest},digest!==undefined);
  const kitPreview = await create(recipe);
  assert.doesNotMatch(JSON.stringify(kitPreview),/Confidential|private-recording/);
  await assert.rejects(create({...recipe,look:"Another look"},kitPreview.review),/Draft changed/);
  await assert.rejects(create({...recipe,purpose:"Something else"},kitPreview.review),/Draft changed/);
  const published = await create(recipe,kitPreview.review);
  const result = await listLibrary(workspace,{kind:"style",query:"science roundups"});
  assert.deepEqual(result.items.map(i=>i.id),[published.id]);
  const next = {...recipe,previousStyleId:published.id,workflow:"Prefer a wide view."};
  const changed = await create(next,(await create(next)).review);
  assert.equal(changed.version,"1.0.1");
  assert.equal(changed.id,published.id,"a style keeps one id for life");
  assert.deepEqual(store.snapshot(),original);
  const originalKit=await readLibraryStyle(workspace,published.id);
  assert.equal(originalKit.pack!.members.length,3);
  const privateRoot=await privatePackDirectory(workspace);
  const dest=path.join(workspace,"connected");
  await fs.mkdir(dest);
  const grant=await grantInstructionDestination(workspace,dest);
  async function transfer(id:string) {
    const collection=id.split(":")[1], folder=path.join(privateRoot,collection);
    const files=[];
    for(const file of await fs.readdir(folder,{recursive:true})){
      const src=path.join(folder,file);
      if((await fs.stat(src)).isFile())files.push({path:file.split(path.sep).join("/"),data:await fs.readFile(src)});
    }
    await installCommunity(workspace,grant.id,encodeCommunityArchive(files),null);
    const styleId=grant.id+":"+collection+":look";
    const detail=await readLibraryStyle(workspace,styleId);
    return pinLibraryStyle(workspace,styleId,store.directory,{expectedDigest:detail.digest});
  }
  const copy=await transfer(published.id);
  const connected=await listLibrary(workspace,{styleId:copy.pack!.entry.split(":").slice(0,2).join(":")+":look"});
  assert(connected.items.some(i=>i.tags.includes("transition")));
  assert.equal((await packInstruction(store.directory,copy,copy.pack!.entry)).text,next.workflow);
  const imported=await transfer(saved.id);
  const sceneId=imported.pack!.members.find(m=>m.kind==="scene")!.id;
  assert.equal((await readPrivatePack(workspace,sceneId)).info.digest,saved.digest);
  await fs.rename(dest,path.join(workspace,"disconnected"));
  const roundTrip=await prepareWalkthrough(store,{...p,library:{style:imported}},{...binding,sceneId},scratch);
  assert.equal(roundTrip.project.motions.length,2);
  assert.equal(roundTrip.project.library!.style!.ref.digest,imported.ref.digest);
  for (const m of copy.pack!.members.filter(m=>m.kind==="graphic")) {
    const g=await loadLibraryGraphic(workspace,m.id,scratch,copy,store.directory);
    assert.equal(g.motion.parameters.label,"Example");
    assert.equal(g.motion.parameters.accent,"#0088cc");
  }
});

test("private styles package inline designs without instance copy and retain off-timeline choices", async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"reuse-")));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  await store.create("Original");
  const commit = (command:Command) => store.commit(command,store.project!.revision);
  const vars = [{id:"left",type:"string",default:"Before"},{id:"right",type:"string",default:"After"},
    {id:"accent",type:"color",default:"#123456"}];
  const html = (body:string, inputs=vars) => `<html data-composition-variables='${JSON.stringify(inputs)}'><body><main data-composition-id="main" data-duration="3">${body}</main><script>window.__timelines={main:{seek(){}}}</script></body></html>`;
  async function inline(source:string, parameters:Record<string,string> = {}) {
    const id = "m"+store.project!.revision;
    await commit({type:"motion",start:ticks(3*store.project!.clips.length),motion:{
      id,name:"Local",engine:"hyperframes/1",duration:ticks(3),revision:1,source,parameters}});
    return store.project!.clips.find(c=>c.motionId===id)!.id;
  }
  const choice = (clipId:string,name="Pair")=>({clipId,name,kind:"scene" as const,when:"Show both items"});
  const spec = {name:"Reusable",look:"Warm tones",workflow:"Compare two items.",purpose:"Small tutorials"};
  const request = (components:ReturnType<typeof choice>[])=>({revision:store.project!.revision,spec:{...spec,components}});
  for (const [src,error] of [
    [html('<img src="missing.png">'),/missing|access|not found/i],
    [html('<img src="https://example.org/icon.svg">'),/remote/i],
    [html('<video src="data:video/mp4;base64,AA=="></video>'),/embedded|footage/i],
    [html('<img src="nami-media:private">'),/local|resource/i],
    [html('<img src="../other.png">'),/escapes|access/i],
    [html("").replace(',"default":"Before"', ''),/neutral default/],
    ["<html><body></body></html>",/composition-id/]
  ] as const) {
    const bad = request([choice(await inline(src))]);
    await assert.rejects(authorPack(store,bad),error);
  }
  const input = path.join(root,"art");
  await fs.mkdir(input);
  const entry = path.join(input,"print.html");
  await fs.writeFile(entry,html('<img src="materials/brand.svg">',[{id:"picture",type:"image",default:"sample.svg"}]));
  await fs.mkdir(path.join(input,"materials"));
  for(const file of ["sample.svg","materials/brand.svg","private.svg"]) await fs.writeFile(path.join(input,file),"<svg/>");
  const print = await loadSourcePackage({entry,projectRoot:input,destination:store.directory,roots:[{id:"art",name:"Art",path:input}]});
  const replacementId = "29aa2d18-1c17-4c7e-9105-2f472663aeca";
  const pinned = await pinProjectImages(print,{picture:"asset:"+replacementId},store.directory,
    async()=>({file:path.join(input,"private.svg"),kind:"image"}));
  await commit({type:"motion",start:ticks(3*store.project!.clips.length),motion:{...pinned.motion,parameters:pinned.parameters}});
  const poster = choice(store.project!.clips.find(c=>c.motionId===print.id)!.id);
  const preview = await authorPack(store,request([poster]));
  assert.ok("choices" in preview);
  assert.deepEqual(preview.choices[0].files.sort(),["source/materials/brand.svg","source/print.html","source/sample.svg"]);
  assert.deepEqual(preview.choices[0].defaults,{picture:"source/sample.svg"});
  const pair = choice(await inline(html(""),{left:"Confidential",accent:"#ee6600"}));
  const stale = request([pair]);
  const first = await authorPack(store,stale);
  const art = {...choice(await inline(html('<svg viewBox="0 0 1 1"></svg>',[])),"Wipe"),kind:"transition" as const,when:"Change topics"};
  await assert.rejects(authorPack(store,{...stale,digest:first.review},true),/Project changed/);
  await fs.mkdir(path.join(store.directory,"media"),{recursive:true});
  await fs.writeFile(path.join(store.directory,"media/tap.wav"),"fixture");
  await commit({type:"import",takeId:"tap",assets:[{id:"tap",takeId:"tap",name:"Tap",kind:"audio",duration:ticks(1),hasAudio:true,path:"media/tap.wav"}]});
  const original = store.snapshot()!;
  const initial = {revision:original.revision,spec:{...spec,components:[pair,art],sounds:[{name:"Tap",assetId:"tap",when:"On entry"}]}};
  const draft = await operationScope.run({ check() {}, inputs: [] }, () => authorPack(store,initial));
  assert.ok("choices" in draft);
  assert.deepEqual(draft.choices[0].defaults,{left:"Before",right:"After",accent:"#ee6600"});
  assert.deepEqual(draft.choices[0].controls.map(c=>c.id),["left","right","accent"]);
  assert.equal(draft.choices[1].sourceOnly,true);
  assert.equal(draft.choices[1].embeddedArt,true);
  assert.doesNotMatch(JSON.stringify(draft),/Confidential/);
  assert.deepEqual(store.snapshot(),original);
  assert.equal((await listLibrary(root,{kind:"style",query:"Reusable"})).items.length,0);
  assert.ok(!(await fs.readdir(path.join(root,".nami-editor"))).some(p=>p.startsWith(".namicut-draft-")));
  const saved = await authorPack(store,{...initial,digest:draft.review},true);
  assert.equal(saved.digest, (await readLibraryStyle(root, saved.id)).digest);
  assert.deepEqual(store.snapshot(),original);
  await store.create("Second");
  const replacement = choice(await inline(html("Updated")));
  const changed = {revision:store.project!.revision,spec:{...spec,purpose:undefined,previousStyleId:saved.id,components:[replacement]}};
  const next = await authorPack(store,changed);
  assert.ok("choices" in next);
  assert.deepEqual(next.retainedSounds,["Tap"]);
  assert.equal(next.purpose,spec.purpose);
  assert.deepEqual(next.choices.map(c=>[c.name,c.retained,c.kind,c.when]),[["Pair",false,"scene",pair.when],["Wipe",true,"transition",art.when]]);
  const updated = await authorPack(store,{...changed,digest:next.review},true);
  const newer = await readLibraryStyle(root,updated.id);
  assert.equal(newer.sounds.length,1);
  assert.equal(newer.sounds[0].group,"On entry");
  assert.equal(newer.pack!.members.length,3);
  const pin = await pinLibraryStyle(root,updated.id,store.directory,{expectedDigest:newer.digest});
  await fs.rename(await privatePackDirectory(root),path.join(root,"offline"));
  for(const m of pin.pack!.members.filter(m=>m.kind==="graphic")){
    const {motion} = await loadLibraryGraphic(root,m.id,store.directory,pin,store.directory);
    assert.equal(motion.duration,ticks(3));
    if(m.name==="Pair") assert.match(motion.source,/Updated/);
    else assert.match(motion.source,/svg/);
  }
  await store.open(original.id);
  assert.deepEqual(store.snapshot(),original);
});

test("publishing a staged library item preserves occupied names and cleans failed reservations", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pack-publish-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const stage = path.join(root, "stage"), target = path.join(root, "version");
  await assert.rejects(publishNewDirectory(stage, target));
  assert.deepEqual(await fs.readdir(root), []);
  await fs.mkdir(stage);
  await fs.writeFile(path.join(stage, "item"), "new");
  await fs.mkdir(target);
  await assert.rejects(publishNewDirectory(stage, target));
  assert.deepEqual(await fs.readdir(target), []);
  await fs.writeFile(path.join(target, "item"), "original");
  await assert.rejects(publishNewDirectory(stage, target));
  assert.equal(await fs.readFile(path.join(target, "item"), "utf8"), "original");
  await fs.rename(target, path.join(root, "original"));
  await publishNewDirectory(stage, target);
  assert.equal(await fs.readFile(path.join(target, "item"), "utf8"), "new");
  assert.deepEqual((await fs.readdir(root)).sort(), ["original", "version"]);
});
