import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, fullRect, ticks, timelineTranscript, validate, type Command, type Project } from "../packages/project-core";
import { refineMatte } from "../packages/project-core/cutout";
import { cleanupFilter, AudioProcessing } from "../apps/desktop/process-audio";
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
  for (const name of ["editor_cutout","editor_process_audio"]) {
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
