import { FirstCutService } from "../apps/desktop/first-cut-service";
import type { ProjectStore } from "../packages/project-core/store";
import test from "node:test";
import { operationScope, checkOperation } from "../packages/project-core/operation-scope";
import assert from "node:assert/strict";
import {
  TranscriptionQueue,
  takeSpeechAssets,
  cameraImportSpeechAssets,
  type TranscriptionQueueSnapshot,
} from "../apps/desktop/transcription-queue";
import { createProject, apply, type Command, type Project } from "../packages/project-core/index";

function makeStore(project: Project) {
  let busy = "";
  const commits: Command[] = [];
  const store = {
    project,
    directory: "/tmp/test-project",
    get busy() {
      return busy;
    },
    set busy(v: string) {
      busy = v;
    },
    async assetPath(id: string) {
      return `/tmp/test-project/media/${id}.mov`;
    },
    async commit(cmd: Command, rev: number) {
      if (rev !== store.project.revision) throw new Error("Project changed");
      checkOperation();
      commits.push(cmd);
      store.project = apply(store.project, cmd, rev);
      return store.project;
    },
  };
  return { store, commits };
}

test("TranscriptionQueue runs sequentially without blocking busy, skips already-transcribed on onlyMissing, and commits on latest revision", async () => {
  const p = createProject("Queue Test");
  p.assets.push(
    { id: "a1", name: "scene1.mov", kind: "video", path: "media/a1.mov", duration: 5_000_000, hasAudio: true },
    { id: "a2", name: "scene2.mov", kind: "video", path: "media/a2.mov", duration: 6_000_000, hasAudio: true },
    { id: "a3", name: "silent.png", kind: "image", path: "media/a3.png", duration: 3_000_000, hasAudio: false },
  );
  p.transcript.push({ id: "w0", assetId: "a1", text: "Existing", start: 0, end: 500_000 });

  const { store } = makeStore(p);
  const events: TranscriptionQueueSnapshot[] = [];
  const ran: string[] = [];
  let releaseSecond!: () => void;
  const secondGate = new Promise<void>((r) => { releaseSecond = r; });

  const queue = new TranscriptionQueue({
    viewFor: async () => store as any,
    resolveModel: async (pref) => pref || "small",
    transcribe: async (file, _model, _cache, notify) => {
      ran.push(file);
      notify("Transcribing 50%");
      // Simulate concurrent user edit while transcribing (bumps revision!)
      store.project = { ...store.project, revision: store.project.revision + 1 };
      await secondGate;
      notify("Transcribing 100%");
      return { words: [{ text: "Hello", start: 0.2, end: 0.6 }] };
    },
    cancelCurrent: () => {},
    emit: (e: any) => {
      if (e.type === "transcriptionQueue") events.push(e.queue);
    },
  });

  // onlyMissing should skip a1 (already transcribed) and a3 (no audio), queuing only a2.
  const res = await queue.enqueue(p.id, ["a1", "a2", "a3"], { onlyMissing: true });
  assert.equal(res.queued, 1);
  assert.equal(store.busy, ""); // Editor is NOT locked!

  // Dedupe: enqueuing a2 again while active adds 0.
  const dup = await queue.enqueue(p.id, ["a2"], { onlyMissing: true });
  assert.equal(dup.queued, 0);

  releaseSecond();
  await new Promise((r) => setTimeout(r, 20));

  assert.deepEqual(ran, ["/tmp/test-project/media/a2.mov"]);
  // Existing a1 transcript untouched, new a2 word added cleanly despite concurrent revision bump.
  assert.equal(store.project.transcript.filter((w) => w.assetId === "a1").length, 1);
  assert.equal(store.project.transcript.filter((w) => w.assetId === "a2").length, 1);
  assert.equal(store.project.transcript.find((w) => w.assetId === "a2")?.text, "Hello");
  assert.equal(queue.status(p.id).active, null);
  assert.ok(events.some((s) => s.active?.assetId === "a2"));
});

test("auto mode skips silently when no local model is installed; manual mode throws clearly", async () => {
  const p = createProject("No Model");
  p.assets.push({ id: "a1", name: "scene1.mov", kind: "video", path: "media/a1.mov", duration: 4_000_000, hasAudio: true });
  const { store } = makeStore(p);
  const queue = new TranscriptionQueue({
    viewFor: async () => store as any,
    resolveModel: async () => null,
    transcribe: async () => ({ words: [] }),
    cancelCurrent: () => {},
    emit: () => {},
  });

  const autoRes = await queue.enqueue(p.id, ["a1"], { onlyMissing: true, auto: true });
  assert.equal(autoRes.queued, 0);
  assert.equal(autoRes.skipped, "no-model");

  await assert.rejects(() => queue.enqueue(p.id, ["a1"], { onlyMissing: true }), /Download a local transcription model/);
});

test("takeSpeechAssets and cameraImportSpeechAssets pick speech sources and skip music/B-roll", () => {
  const p = createProject("Auto Pick");
  p.assets.push(
    { id: "mic", name: "mic.m4a", kind: "audio", path: "media/mic.m4a", duration: 5_000_000, hasAudio: true },
    { id: "cam", name: "cam.mov", kind: "video", path: "media/cam.mov", duration: 5_000_000, hasAudio: true },
    { id: "broll", name: "broll.mov", kind: "video", path: "media/broll.mov", duration: 5_000_000, hasAudio: true },
    { id: "music", name: "bed.wav", kind: "audio", path: "media/bed.wav", duration: 5_000_000, hasAudio: true },
  );
  p.clips.push(
    { id: "c1", assetId: "cam", trackId: "camera", name: "cam", start: 0, in: 0, duration: 5_000_000, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 1, muted: false },
    { id: "c2", assetId: "broll", trackId: "video", name: "broll", start: 0, in: 0, duration: 5_000_000, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 1, muted: false },
    { id: "c3", assetId: "music", trackId: "audio", name: "bed", start: 0, in: 0, duration: 5_000_000, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 1, muted: false },
  );

  // Take with separate mic prefers mic over camera
  assert.deepEqual(
    takeSpeechAssets(p, {
      id: "t1",
      name: "Take 1",
      createdAt: "",
      assetIds: ["cam", "mic"],
      capture: {
        clock: "host",
        sources: [
          { role: "camera", assetId: "cam", startOffset: 0 },
          { role: "microphone", assetId: "mic", startOffset: 0 },
        ],
      },
    }),
    ["mic"],
  );

  // Camera import auto-picks ONLY camera track video with audio, never video/B-roll or audio/music
  assert.deepEqual(cameraImportSpeechAssets(p, ["cam", "broll", "music"]), ["cam"]);
});

import { chooseModel, speechSources, turbo } from "../packages/project-core/speech-policy";
import { alignExistingWords, speechWords } from "../packages/project-core/word-alignment";
import { readingTranscript, type SpeechAnalysis } from "../packages/project-core/speech";

const quiet:SpeechAnalysis = {version:1,method:"silero-vad",duration:5_000_000,activity:[],quiet:[{start:0,end:5_000_000}]};
function sample() {
  const p=createProject("Speech");
  return apply(p,{type:"import",assets:["microphone","voiceover","camera"].map(id=>({
    id,name:id+".mp4",kind:id==="camera"?"video":"audio",path:"media/"+id+".mp4",duration:5_000_000,hasAudio:true,
  }))},p.revision);
}
test("Auto respects language, manual model and missing downloads",()=>{
  assert.equal(chooseModel([turbo,"small.en"]),"small.en");
  assert.equal(chooseModel(["small.en",turbo],"auto","auto"),turbo);
  assert.equal(chooseModel(["small.en"],"auto","es"),null);
  assert.equal(chooseModel(["base","small.en"],"small.en","fr"),null);
  assert.equal(chooseModel(["small.en"],"base"),null);
});
test("isolated mic wins over linked camera and independent voiceover remains eligible",()=>{
  const p=sample();
  for(const c of p.clips) if(c.assetId!=="voiceover") c.linkId="take";
  assert.deepEqual(speechSources(p).sort(),["microphone","voiceover"]);
  p.clips.find(c=>c.assetId==="microphone")!.muted=true;
  assert.deepEqual(speechSources(p).sort(),["camera","voiceover"]);
});
test("concurrent voices read as passages without changing seek positions",()=>{
  const p=sample();
  for(const c of p.clips)c.start=0;
  p.transcript=["microphone","voiceover","microphone"].map((assetId,i)=>({
    id:String(i),assetId,text:String(i),start:i*200000,end:i*200000+100000}));
  assert.deepEqual(readingTranscript(p).map(w=>w.start),[0,400000,200000]);
  assert.deepEqual(readingTranscript(p,["voiceover"],true).map(w=>w.start),[200000]);
});
test("a silent result stays complete, force is explicit and joined jobs commit once",async()=>{
  const p=sample(),{store,commits}=makeStore(p);
  p.assets[0].speech=quiet;
  const id=p.assets[0].id;
  const q=new TranscriptionQueue({viewFor:async()=>store as any,resolveModel:async()=> "small.en",
    transcribe:async(_f,_m,_c,_n,{force})=>{assert.equal(force,true);return {words:[],analysis:quiet}},emit:()=>{}});
  assert.equal((await q.enqueue(p.id,[id],{onlyMissing:true})).queued,0);
  await q.enqueue(p.id,[id]);
  await Promise.all([q.waitFor(p.id,id,()=>{}),q.waitFor(p.id,id,()=>{})]);
  assert.equal(commits.length,1);
  assert.equal((await q.enqueue(p.id,[id],{onlyMissing:true})).queued,0);
});
test("cancelling or correcting while recognition runs preserves user words",async()=>{
  for(const action of ["edit","cancel"]){
    const p=sample(),{store,commits}=makeStore(p),id=p.assets[0].id;
    p.transcript=[{id:"w",text:"Original",start:100,end:200,assetId:id}];
    const q=new TranscriptionQueue({viewFor:async()=>store as any,resolveModel:async()=> "small.en",
      transcribe:async(_f,_m,_c,_n,{signal})=>{
        if(action==="edit")p.transcript[0].text="Corrected";
        else { q.cancel(p.id,id); assert.ok(signal.aborted); }
        return {words:[{text:"Replacement",start:0,end:0.7}]};
      },emit:()=>{}});
    await q.enqueue(p.id,[id]);
    await assert.rejects(q.waitFor(p.id,id,()=>{}),/Cancelled|edits were kept/);
    assert.equal(commits.length,0);
    assert.equal(store.project.transcript[0].text,action==="edit"?"Corrected":"Original");
  }
});
test("padded onsets are clipped at observed boundaries, ambiguous timings marked",()=>{
  const words=speechWords([{text:"A",start:-1000,end:100000},{text:"B",start:0,end:300000},
    {text:"C",start:250000,end:5100000}],{...quiet,quiet:[]});
  assert.deepEqual(words.map(w=>[w.start,w.end]),[[0,100000],[100000,250000],[250000,5000000]]);
  assert.ok(words[0].timingUncertain && words[1].timingUncertain);
});
test("long timing repairs keep corrected IDs and use bounded matched sections",()=>{
  const words=Array.from({length:2100},(_,i)=>({id:i,text:"word"+i,start:i*2000,end:i*2000+1000}));
  const fresh=words.map(w=>({...w,start:w.start+100,end:w.end+100}));
  words[25].text="corrected";
  const aligned=alignExistingWords(words,fresh,{...quiet,quiet:[]});
  assert.equal(aligned[25].text,"corrected");
  assert.equal(aligned[2099].id,2099);
  assert.equal(aligned[2099].start,fresh[2099].start);
});

test("queued timing repair retains corrections, IDs and uncertainty",async()=>{
  const p=sample(),{store}=makeStore(p),id=p.assets[0].id;
  p.transcript=[{id:"stable",assetId:id,text:"Corrected",start:1,end:500000}];
  const q=new TranscriptionQueue({viewFor:async()=>store as any,resolveModel:async()=> "small.en",
    transcribe:async()=>({words:[{text:"Corrected",start:0.1,end:0.4,timingUncertain:true}],
      analysis:{...quiet,quiet:[],activity:[{start:0,end:500000}]}}),emit:()=>{}});
  await q.enqueue(p.id,[id],{repair:true});
  await q.waitFor(p.id,id,()=>{});
  assert.deepEqual(store.project.transcript,[{id:"stable",assetId:id,text:"Corrected",start:100000,end:400000,timingUncertain:true}]);
});

test("revoked transcription cannot save or resume, independent subscribers still receive their words", async () => {
  const p = createProject();
  for (const id of ["solo", "shared", "desktop"])
    p.assets.push({ id, name: id, kind: "audio", path: id, hasAudio: true, duration: 1000000 });
  const { store, commits } = makeStore(p);
  let started!: () => void, release!: () => void;
  const decoding = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const q = new TranscriptionQueue({
    viewFor: async () => store as any, resolveModel: async () => "small", emit() {},
    transcribe: async () => {
      started();
      await gate;
      return { words: [{ text: "Hi", start: 0.1, end: 0.4 }] };
    },
  });
  let revoked = false;
  const check = () => { if (revoked) throw Error("revoked"); };
  await operationScope.run({ check }, () => q.enqueue(p.id, ["solo", "shared"], { owner: "A" }));
  await decoding;
  assert.equal(q.status(p.id, "B").active, null);
  assert.deepEqual(q.status(p.id, null).queued, []);
  await operationScope.run({ check() {} }, () => q.enqueue(p.id, ["shared"], { owner: "B" }));
  await q.enqueue(p.id, ["solo", "shared"], { owner: "C" });
  q.detach("C");
  assert.deepEqual(q.status(p.id, "C").queued, []);
  assert.equal(q.status(p.id, "C").active, null);
  assert.equal(q.status(p.id, "A").active?.assetId, "solo");
  await q.enqueue(p.id, ["desktop"]);
  assert.deepEqual(q.status(p.id, "B").queued.map(q => q.assetId), ["shared"]);
  assert.deepEqual(q.status(p.id, null).queued.map(q => q.assetId), ["desktop"]);
  revoked = true;
  release();
  await Promise.all(["desktop", "shared"].map(id => q.waitFor(p.id, id, () => {})));
  assert.equal(commits.length, 2);
  assert.deepEqual(store.project.transcript.map(w => w.assetId), ["desktop", "shared"]);
});

test("excluded speech and existing words follow processed audio through multiple passes",async()=>{
  const p=createProject();
  for(const [id,sourceId] of [["take",""],["voice","take"],["leveled","voice"]])
    p.assets.push({id,name:id,kind:"audio",path:id,hasAudio:true,duration:1000000,
      processed:sourceId?{sourceId,stem:"voice",action:"denoise",run:id,humHz:0,fingerprint:id}:undefined});
  const {store,commits}=makeStore(p);
  const state={excluded:["take"]};
  const q=new TranscriptionQueue({viewFor:async()=>store as any,speechState:async()=>state,resolveModel:async()=>"small",
    transcribe:async()=>({words:[{text:"Hi",start:0,end:.4}]}),emit(){}});
  await assert.rejects(q.enqueue(p.id,["leveled"],{owner:"agent",onlyMissing:true}),/excluded/);
  assert.equal((await q.enqueue(p.id,["voice"],{auto:true,onlyMissing:true})).queued,0);
  state.excluded=[];
  assert.equal((await q.enqueue(p.id,["leveled","take"],{owner:"agent",onlyMissing:true})).queued,1);
  await q.waitFor(p.id,"take",()=>{});
  assert.equal((await q.enqueue(p.id,["voice"],{owner:"agent",onlyMissing:true})).queued,0);
  const svc = new FirstCutService({ ffmpeg: "", emit() {}, speech: {
    queue: q, preferences: async () => ({ model: "small", language: "en" }),
  } });
  for (const action of ["status", "prepare"] as const) {
    const result = await svc.prepare(store as unknown as ProjectStore, { action, assetId: "leveled" }, "agent");
    assert.equal(result.assetId, "leveled");
    assert.equal(result.status, "ready");
  }
  assert.equal(commits.length,1);
});

test("cancelling transcription at the persistence boundary prevents a late write",async()=>{
  const p=createProject();
  p.assets.push({id:"take",name:"Take",kind:"audio",path:"take",hasAudio:true,duration:1000000});
  const {store,commits}=makeStore(p);
  const q=new TranscriptionQueue({viewFor:async()=>store as any,resolveModel:async()=>"small",
    transcribe:async()=>({words:[{text:"Hi",start:0,end:.4}]}),emit(){}});
  const commit=store.commit;
  store.commit=async(cmd,rev)=>{q.cancel(p.id,"take");return commit(cmd,rev);};
  await q.enqueue(p.id,["take"]);
  await q.waitFor(p.id,"take",()=>{}).catch(()=>{});
  assert.equal(commits.length,0);
});

test("excluding a parent while a model loads stops the requested derivative",async()=>{
  const p=createProject();
  p.assets.push({id:"take",name:"Take",kind:"audio",path:"take",hasAudio:true,duration:1000000},
    {id:"voice",name:"Voice",kind:"audio",path:"voice",hasAudio:true,duration:1000000,
      processed:{sourceId:"take",stem:"voice",action:"denoise",run:"r",humHz:0,fingerprint:"take"}});
  const {store}=makeStore(p),state={excluded:[] as string[]};
  const q=new TranscriptionQueue({viewFor:async()=>store as any,speechState:async()=>state,
    resolveModel:async()=>{state.excluded.push("take");return "small";},
    transcribe:async()=>assert.fail("Skipped sources must not reach the model"),emit(){}});
  await assert.rejects(q.enqueue(p.id,["voice"],{owner:"agent",onlyMissing:true}),/excluded/);
});

test("missing local speech tools stop new work before the worker starts", async () => {
  const p = createProject("Missing tools");
  p.assets.push({ id:"recording", name:"demo", kind:"video", path:"media/demo.mp4", duration:4_000_000, hasAudio:true });
  const {store} = makeStore(p);
  const queue = new TranscriptionQueue({
    viewFor: async () => store as any, resolveModel: async () => "small",
    toolsReady: async () => false, emit() {},
    transcribe: async () => assert.fail("No worker without speech tools"),
  });
  assert.equal((await queue.enqueue(p.id, ["recording"], {auto:true})).queued, 0);
  await assert.rejects(queue.enqueue(p.id, ["recording"]), /import timed text/);
  p.transcript.push({ assetId:"recording", id:"word", start:0, end:500_000, text:"Ready" });
  assert.equal((await queue.enqueue(p.id, ["recording"], {onlyMissing:true})).queued, 0);
});

test("First Cut joins one local transcription, preserves corrections and never queues on preview", async () => {
  const project = createProject("No words yet");
  const assetId = "film";
  project.assets.push({ id: assetId, name: "film.mov", kind: "video", path: "media/film.mov", duration: 5_000_000, hasAudio: true });
  const { store, commits } = makeStore(project);
  const view = store as unknown as ProjectStore;
  let installed = false;
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  let jobs = 0;
  const queue = new TranscriptionQueue({
    viewFor: async () => view,
    resolveModel: async () => installed ? "small" : null,
    emit: () => {},
    transcribe: async (_file, model, _cache, _notify, options) => {
      jobs++;
      assert.equal(model, "small");
      assert.equal(options.language, "en");
      await gate;
      return { words: [{ text: "Testing", start: 0.2, end: 0.6 }] };
    },
  });
  const svc = new FirstCutService({ ffmpeg: "", emit: () => {},
    speech: { queue, preferences: async () => ({ model: "small", language: "en" }) } });
  const prepare = (owner = "one") => svc.prepare(view, { assetId, action: "prepare" }, owner);
  const status = (owner = "one") => svc.prepare(view, { assetId, action: "status" }, owner);
  await assert.rejects(svc.plan(view, { assetId }), /prepare/);
  await assert.rejects(prepare(), /model/);
  assert.equal(jobs, 0);
  installed = true;
  assert.equal((await prepare()).status, "transcribing");
  assert.equal((await prepare()).status, "transcribing");
  assert.equal((await status()).status, "transcribing");
  await assert.rejects(status("two"), /No transcript/);
  assert.equal((await prepare("two")).status, "transcribing");
  queue.detach("one");
  await assert.rejects(status(), /No transcript/);
  assert.equal((await status("two")).status, "transcribing");
  assert.equal(commits.length, 0);
  finish();
  await queue.waitFor(project.id, assetId, () => {});
  assert.equal((await status()).status, "ready");
  assert.equal(commits.length, 1);
  await store.commit({ type: "wordText", id: store.project.transcript[0].id, text: "Corrected" }, store.project.revision);
  assert.equal((await prepare()).status, "ready");
  assert.equal(store.project.transcript[0].text, "Corrected");
  assert.equal(jobs, 1);
  const silent = { ...project.assets[0], id: "silent", speech: quiet };
  store.project.assets.push(silent);
  await assert.rejects(svc.prepare(view, { assetId: silent.id, action: "prepare" }), /No speech/);
  assert.equal(jobs, 1);
});
