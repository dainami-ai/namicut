import { MediaSlots } from "../apps/desktop/media-slots";
import { correction, signature } from "../apps/desktop/colour-match";
import { originalPicture } from "../packages/export/original-picture";
import { resolveOutput } from "../packages/project-core/output";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, fullRect, ticks, timelineTranscript, validate, type Command, type Project } from "../packages/project-core";
import { refineMatte } from "../packages/project-core/cutout";
import { cleanupFilter, loudnessGain, AudioProcessing } from "../apps/desktop/process-audio";
import { PROJECT_METHODS, TOOLS, TOOL_METHODS } from "../packages/mcp/tools";
import type { ProjectStore } from "../packages/project-core/store";

function fixture() {
  const p = createProject();
  p.assets.push({id:"v",name:"take",path:"media/v.mov",kind:"video",hasAudio:true,duration:ticks(20),width:640,height:360});
  p.clips.push({id:"a",assetId:"v",trackId:"video",name:"take",rect:fullRect(),fit:"contain",
    start:0,in:ticks(2),duration:ticks(4),speed:2,muted:false,volume:.6,fadeIn:10000});
  p.clips.push({...p.clips[0],id:"b",start:ticks(4),in:ticks(10)});
  p.transcript.push({id:"w",assetId:"v",text:"ten",start:ticks(3),end:ticks(4)});
  validate(p);
  return p;
}
const edit = (p:Project, c:Command) => apply(p,c,p.revision);

test("a grade survives reopening, preserves the shot and does not stack on retry", () => {
  const p = fixture();
  p.clips[0].effects = [{id:"zoom",type:"zoom",from:0,to:ticks(5),params:{scale:1.4}}];
  p.clips[0].crop = {x:.1,y:0,width:.8,height:1};
  const saved = edit(p,{type:"gradeSave",name:"Day",params:{temperature:.15,tint:-.08}});
  const gradeId = saved.grades![0].id;
  const cmd = {type:"gradeApply",gradeId,clipIds:["a"],strength:.5} as const;
  const graded = edit(JSON.parse(JSON.stringify(saved)),{...cmd,clipIds:["a"]});
  const again = edit(graded,{...cmd,clipIds:["a"]});
  assert.deepEqual(graded.clips,again.clips);
  assert.deepEqual(again.clips[1],p.clips[1]);
  assert.equal(again.clips[0].effects![1].params.strength,.5);
  const copy = edit(again,{type:"gradeSave",clipId:"a",name:"Half"});
  assert.equal(copy.grades![1].params.strength,.5);
  const reset = edit(copy,{type:"gradeRemove",gradeId,clipIds:["a"]});
  assert.deepEqual(reset.clips,saved.clips);
  assert.throws(()=>edit(saved,{type:"gradeApply",gradeId,clipIds:["a","missing"]}),/picture/);
  assert.throws(()=>edit(p,{type:"gradeSave",name:"invalid",params:{temperature:2}}),/temperature/);
  assert.throws(()=>edit(p,{type:"cutRange",start:0,end:1} as Command),/ripple/);
});

test("applying speech follows trimmed and retimed clips, preserving transcript, mix and links", () => {
  const p = fixture();
  p.assets.push({id:"voice",name:"voice",path:"media/voice.wav",kind:"audio",hasAudio:true,duration:ticks(20),
    processed:{sourceId:"v",stem:"voice",run:"r",action:"separate",humHz:0,fingerprint:"v"}});
  const cmd:Command = {type:"audioApply",clipIds:["a","b"],voiceId:"voice"};
  const next = edit(p,cmd);
  assert.equal(next.clips.length,4);
  for (const i of [0,1]) {
    const orig = next.clips[i], voice = next.clips[i+2];
    assert.ok(orig.muted && !voice.muted && voice.linkId && voice.linkId === orig.linkId);
    for (const key of ["start","duration","in","speed","volume","fadeIn"] as const) assert.equal(voice[key],orig[key]);
  }
  assert.equal(timelineTranscript(next).length,1);
  assert.equal(timelineTranscript(next)[0].start,ticks(.5));
  assert.throws(()=>edit(next,cmd),/muted/);
  assert.throws(()=>apply(next,cmd,0),/changed/);
  const moved = edit(next,{type:"patch",id:"b",value:{start:ticks(7)}});
  assert.equal(moved.clips.find(c=>c.id===next.clips[3].id)!.start,ticks(7));
  assert.equal(moved.clips[0].start,0);
});

test("pinned processing rejects stale revisions, unknown jobs and unsafe filter values", async () => {
  for (const name of ["editor_cutout","editor_process_audio","editor_transcribe"]) {
    assert.ok(PROJECT_METHODS.has(TOOL_METHODS[name]));
    assert.ok("projectId" in TOOLS.find(t=>t.name===name)!.inputSchema.properties);
  }
  const service = new AudioProcessing(), store = {project:fixture()} as ProjectStore;
  await assert.rejects(service.request(store,{action:"denoise",revision:10,assetId:"v"}),/revision/);
  await assert.rejects(service.request(store,{action:"cancel",jobId:"other"}),/not found/);
  assert.throws(()=>cleanupFilter(-50),/humHz/);
  assert.doesNotMatch(cleanupFilter(0),/bandreject/);
  assert.match(cleanupFilter(120),/bandreject=f=240.*atrim=start_sample=1200/);
});

test("edge refinement uses colour to separate two equally uncertain pixels", () => {
  const alpha = Uint8Array.from([0,128,128,255]);
  const rgb = Uint8Array.from([0,0,0,0,0,0,255,255,255,255,255,255]);
  refineMatte(alpha,rgb,4,1,Uint8Array.from([0,255,0,255]),Uint8Array.from([0,0,0,255,255,255,0,0,0,255,255,255]),2);
  assert.ok(alpha[1]<100 && alpha[2]>150);
  assert.equal(alpha[0],0);
  assert.equal(alpha[3],255);
});

test("primary grades reject tagged HDR and invalid saved parameters", () => {
  const p = edit(fixture(),{type:"gradeSave",name:"Sun",params:{temperature:.08}});
  p.assets[0].hdr = true;
  assert.throws(() => edit(p,{type:"gradeApply",gradeId:p.grades![0].id,clipIds:["a"]}),/SDR/);
  p.grades![0].params.strength = -1;
  assert.throws(() => validate(p),/strength/);
});

test("original picture requires full framing and the whole source with no visual edits", () => {
  const p = fixture();
  p.layoutStyle = {padding:0};
  p.clips = [{...p.clips[0],in:0,duration:ticks(20),speed:1,muted:true}];
  const range = {start:0,end:ticks(20)};
  const request = {kind:"video" as const,originalPicture:true};
  assert.equal(resolveOutput(p,request).format,"mov");
  assert.equal(resolveOutput(p,{kind:"video",size:"original"}).format,"mp4");
  assert.throws(()=>resolveOutput(p,{...request,fps:24}),/overrides/);
  assert.throws(()=>resolveOutput(p,{...request,kind:"audio"}),/overrides/);
  assert.equal(originalPicture(p,range,true).id,"v");
  assert.throws(()=>originalPicture(p,{...range,start:1},false),/untrimmed/);
  for (const change of [{speed:2},{in:1},{duration:6},{start:1},{crop:fullRect()},{appearance:{shadow:1}},
      {effects:[{id:"grade",type:"colour" as const,from:0,to:10,params:{brightness:.1}}]}]) {
    assert.throws(()=>originalPicture({...p,clips:[{...p.clips[0],...change}]},range,true));
  }
  assert.throws(()=>originalPicture({...p,clips:[...p.clips,{...p.clips[0],id:"overlay"}]},range,true));
  const captioned = {...p,captions:[{id:"1",start:0,duration:10,text:"hello"}]};
  assert.throws(()=>originalPicture(captioned,range,true));
  assert.equal(originalPicture(captioned,range,false).id,"v");
  assert.throws(()=>originalPicture({...p,layoutStyle:{padding:.1}},range,true));
  assert.throws(()=>originalPicture({...p,canvas:{...p.canvas,width:1000}},range,true));
});

test("channel gains reverse a colour cast and preserve strength", () => {
  const sample = (r:number,g:number,b:number) => signature(Uint8Array.of(0,0,0,r,g,b,255,255,255));
  const {exposure,temperature,tint,strength} = correction(sample(100,100,100),sample(80,95,110),.7);
  assert.equal(strength,.7);
  for (const [v,gain] of [[80,exposure+temperature],[95,exposure-tint],[110,exposure-temperature]])
    assert.ok(Math.abs(v*2**gain-100)<1e-6);
  assert.throws(()=>signature(new Uint8Array(300)),/midtones/);
});

test("constant loudness gain respects peak headroom and rejects silence", () => {
  assert.equal(loudnessGain(-23,-11,-16).gainDb,7);
  assert.equal(loudnessGain(-23,-3,-16).gainDb,1.5);
  assert.equal(loudnessGain(-14,-1,-16).gainDb,-2);
  assert.throws(()=>loudnessGain(-Infinity,-Infinity,-16),/measurable/);
  assert.throws(()=>cleanupFilter(60,0),/reductionDb/);
  assert.match(cleanupFilter(0,8),/nr=8:/);
});

test("one media slot handles failure and queued cancellation without starting extra workers", async () => {
  const events:boolean[] = [], slots = new MediaSlots(1,on=>events.push(on));
  const abort = new AbortController();
  let finish!: () => void;
  const first = slots.run(()=>new Promise<void>(resolve=>{finish=resolve;}));
  let started = false;
  const second = slots.run(async()=>{started=true;},abort.signal);
  const third = slots.run(async()=>{throw Error("worker failed");});
  abort.abort();
  await assert.rejects(second,/abort/i);
  assert.deepEqual(events,[true]);
  finish();
  await first;
  await assert.rejects(third,/worker failed/);
  assert.equal(started,false);
  assert.deepEqual(events,[true,false]);
});

test("a shortened state response cannot replace composition code", () => {
  assert.throws(()=>edit(fixture(),{type:"motionUpdate",id:"m",source:"[1137 characters; use editor_motion_source]"}),/full composition/);
});
