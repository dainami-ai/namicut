import { captionSegments } from "../packages/project-core/captions";
import { operationScope } from "../packages/project-core/operation-scope";
import { MediaSlots } from "../apps/desktop/media-slots";
import { correction, signature } from "../apps/desktop/colour-match";
import { originalPicture } from "../packages/export/original-picture";
import { resolveOutput } from "../packages/project-core/output";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, fullRect, ticks, timelineTranscript, validate, type Command, type Project } from "../packages/project-core";
import { matteHistory, refineMatte } from "../packages/project-core/cutout";
import { cleanupFilter, loudnessGain, AudioProcessing, voicePlacement } from "../apps/desktop/process-audio";
import { PROJECT_METHODS, TOOLS, TOOL_METHODS } from "../packages/mcp/tools";
import { ProjectStore } from "../packages/project-core/store";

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

import { gradeCode, readCube, tableData } from "../packages/project-core/colour-tables";
import { gradeShader } from "../packages/project-core/grade";
import { customCodeProblem } from "../packages/project-core/custom-effect";
import { cutTransition } from "../packages/project-core/cut-transition";
import { paramAt, paramExpr, type ClipEffect } from "../packages/project-core/effects";
import { echoEstimate, echoFilter } from "../apps/desktop/echo";
import { stabilizeMatte } from "../packages/project-core/cutout";
import { trackCentres } from "../apps/desktop/track-mask";

test("cube interpolation preserves RGB order, strength and pinning after reopening",()=>{
  const identity="LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1";
  const cube=readCube(identity);
  const p=edit(fixture(),{type:"gradeSave",name:"Neutral",cube});
  const q=edit(JSON.parse(JSON.stringify(p)),{type:"gradeApply",gradeId:p.grades![0].id,clipIds:["a"],strength:.6});
  const effect=q.clips[0].effects![0];
  assert.equal(customCodeProblem(effect.code),"");
  const bytes=Buffer.from(tableData(effect.code!)!,"base64");
  const i=3*(2+16*(9+16*13));
  assert.deepEqual([...bytes.subarray(i,i+3)],[34,153,221]);
  assert.equal(effect.params.strength,.6);
  assert.throws(()=>readCube(identity+"\n0 0 0"));
  assert.throws(()=>readCube(identity.slice(0,-6)));
  assert.throws(()=>readCube("LUT_3D_SIZE 256"));
  assert.throws(()=>readCube("DOMAIN_MIN -1 0 0\n"+identity));
  assert.throws(()=>readCube(identity.replace("1 1 1","1 NaN 1")));
  assert.throws(()=>gradeCode(gradeShader,{master:[[0,0],[.1,.1],[.1,.2],[1,1]]}));
  assert.match(gradeCode(gradeShader,{master:[[0,0],[1,1]],blue:[[0,0],[1,.8]]}),/curve_blue/);
});

test("linked ramp stays sample-aligned at every seam and retains exactly one source span",()=>{
  const p=fixture();
  p.clips=[{...p.clips[0],fadeIn:0,linkId:"pair",speed:1}];
  p.assets.push({...p.assets[0],id:"sound",kind:"audio"});
  p.tracks.push({id:"stem",name:"Speech",kind:"audio"});
  p.clips.push({...p.clips[0],id:"linked",trackId:"stem",assetId:"sound"});
  const q=edit(p,{type:"speedRamp",id:"a",rates:[.5,2,1],steps:7});
  assert.equal(q.revision,p.revision+1);
  let t=0,s=ticks(2);
  for(const c of q.clips.filter(v=>v.trackId==="video")){
    assert.equal(c.start,t);assert.equal(c.in,s);
    const partner=q.clips.find(v=>v.id!==c.id&&v.linkId===c.linkId)!;
    assert.deepEqual([partner.in,partner.start,partner.speed],[s,t,c.speed]);
    t+=c.duration;s+=Math.round(c.duration*c.speed!);
  }
  assert.equal(s,ticks(6));
  assert.throws(()=>edit(p,{type:"speedRamp",id:"a",rates:[0,2]}));
  p.clips.push({...p.clips[0],id:"c",linkId:null,start:ticks(4)});
  assert.throws(()=>edit(p,{type:"speedRamp",id:"a",rates:[.5,.7]}),/overlap/);
});

test("key interpolation and two-sided transitions stay on source time",()=>{
  const e:ClipEffect={id:"a",type:"zoom",from:0,to:1000,params:{},keys:[
    {at:0,ease:"smooth",params:{scale:1}},{at:400,ease:"hold",params:{scale:2}},{at:800,params:{scale:3}}]};
  assert.equal(paramAt(e,"scale",100),1.15625);
  assert.equal(paramAt(e,"scale",799),2);
  assert.equal(paramAt(e,"scale",800),3);
  assert.match(paramExpr(e,"scale","t"),/3-2/);
  const p=fixture(),q=edit(p,cutTransition(p,"a","b","dip",400000));
  const next=edit(q,cutTransition(q,"a","b","flash",400000));
  assert.equal(next.clips[0].effects!.length,1);
  assert.equal(next.clips[0].effects![0].from,9600000);
  assert.equal(next.clips[1].effects![0].from,10000000);
  assert.throws(()=>cutTransition(q,"b","a","flash",400000));
});

test("push scales one sample per pixel so UI edges never crossfade with a second copy",()=>{
  const p=fixture(), q=edit(p,cutTransition(p,"a","b","push",200000));
  for(const clip of q.clips.slice(0,2)){
    const effect=clip.effects![0];
    assert.equal(effect.code!.match(/texture\s*\(/g)?.length,1);
    assert.equal(paramAt(effect,"mixAmount",(effect.from+effect.to)/2),.5);
  }
});

test("delayed copy detection rejects silence and recovers a known reflection",()=>{
  let seed=7;
  const x=Float32Array.from({length:32000},()=>((seed=seed*16807%2147483647)/2147483647)-.5);
  const y=x.map((v,i)=>v+.35*(x[i-1200]||0));
  assert.equal(echoEstimate(y)?.delayMs,150);
  assert.equal(echoEstimate(x),undefined);
  assert.equal(echoEstimate(new Float32Array(8000)),undefined);
  assert.throws(()=>echoFilter(-1,.5));
  assert.match(echoFilter(100,.3),/adelay=4800S/);
});

test("stable pixels damp alpha noise and moving pixels retain their new matte",()=>{
  const rgba=Uint8Array.of(12,12,12,100,90,40,30,100);
  stabilizeMatte(rgba,Uint8Array.of(12,12,12,150,12,12,12,155));
  assert.deepEqual([...rgba],[12,12,12,130,90,40,30,100]);
  const raw=new Uint8Array(192*108*3);
  const box={x:40/192,y:40/108,width:20/192,height:20/108};
  assert.throws(()=>trackCentres(raw,box,0),/contrast/);
  for(let n=0;n<3;n++) for(let y=40;y<60;y++) for(let x=40;x<60;x++)
    raw[192*(108*n+y)+x+n*4]=(x*51+y*23)%256;
  const keys=trackCentres(raw,box,100000);
  assert.equal(keys[2].params.cx,58/192);assert.equal(keys[2].at,300000);
});

import { candidates, compareSpeech, methods, sampleRanges, speechStats } from "../packages/project-core/speech-quality";
import { autoOptions } from "../apps/desktop/speech-trial";

test("speech sampling covers both ends without scanning the entire programme",()=>{
  assert.deepEqual(sampleRanges(ticks(2400)).map(r=>[r.start,r.length]),[
    [0,ticks(6)],[ticks(1197),ticks(6)],[ticks(2394),ticks(6)]]);
  assert.deepEqual(sampleRanges(ticks(4)),[{start:0,length:ticks(4)}]);
  assert.deepEqual(sampleRanges(ticks(30),[ticks(29)]),[{start:ticks(29),length:ticks(1)}]);
  for(const v of [[-1],[NaN],[0,0],[1,2,3,4],[ticks(10)],[]]) assert.throws(()=>sampleRanges(ticks(10),v));
});

test("automatic speech policy allows overrides without weakening the preserve instruction",()=>{
  const stats=speechStats(new Float32Array(8000));
  assert.deepEqual(candidates(stats,"balanced",false),[]);
  const noisy={...stats,high:-12,floorDb:-24,contrastDb:12};
  assert.deepEqual(candidates(noisy,"balanced",false),["denoise","separate"]);
  assert.deepEqual(candidates(noisy,"preserve",false),["denoise"]);
  assert.deepEqual(candidates(noisy,"isolate",false),["separate"]);
  assert.deepEqual(candidates(noisy,"balanced",false,["enhance","denoise"]),["enhance","denoise"]);
  assert.throws(()=>autoOptions({methods:["separate"],policy:"preserve"},ticks(2)));
  assert.throws(()=>autoOptions({methods:["denoise"],policy:"isolate"},ticks(2)));
  assert.throws(()=>autoOptions({methods:[]},ticks(2)));
  const schema=TOOLS.find(t=>t.name==="editor_process_audio")!.inputSchema.properties;
  assert.deepEqual(new Set((schema.methods as {items:{enum:string[]}}).items.enum),new Set(methods));
});

test("active sound is protected against muting, gain-only changes and misalignment",()=>{
  const voice=Float32Array.from({length:24000},(_,i)=> i%4000<1200 ? 0 : Math.sin(i*.29)*.25);
  const noisy=voice.map((x,i)=>x+.03*Math.sin(2*Math.PI*120*i/8000));
  assert.equal(speechStats(noisy).humHz,120);
  assert.equal(compareSpeech(noisy,voice,"denoise","balanced").rejected,undefined);
  assert.ok(compareSpeech(noisy,noisy.map(v=>v*.03),"denoise","balanced").rejected);
  assert.ok(compareSpeech(noisy,new Float32Array(noisy.length),"separate","isolate").rejected);
  assert.ok(compareSpeech(noisy,voice.subarray(300),"denoise","balanced").rejected);
  const damaged=voice.slice();
  damaged.fill(0,4000,12000);
  assert.ok(compareSpeech(noisy,damaged,"denoise","balanced").rejected);
  assert.match(cleanupFilter(0,14,-41),/nf=-41/);
  assert.throws(()=>cleanupFilter(0,14,Infinity));
});

test("speech reports distinguish loudness correction from noise suppression",()=>{
  const clean=Float32Array.from({length:48000},(_,i)=>i%4000<800 ? 0 : Math.sin(i*.2)*.18);
  const varying=clean.map((x,i)=>i<16000?x*.1:x);
  assert.deepEqual(candidates(speechStats(varying),"balanced",false,["level"]),["level"]);
  const improved=compareSpeech(varying,clean,"level","balanced");
  assert.ok(improved.rangeDropDb!>19 && improved.score!>0);
  assert.ok(compareSpeech(varying,varying,"level","balanced").rejected);
});

import { flags, pictureStats, whiteBalance, portraitShader, replaceLook, detailShader } from "../packages/project-core/picture";
import { stabilizer } from "../apps/desktop/track-mask";
import { combineMattes, matteQuality } from "../packages/project-core/cutout";

test("picture measurements flag crushed and clipped frames without inventing a neutral",()=>{
  const black=pictureStats(new Uint8Array(180),10);
  assert.ok(flags(black).includes("near-black frame"));
  assert.equal(whiteBalance(black,1).exposure,0);
  const red=pictureStats(new Uint8Array(Array(60).fill([255,30,15]).flat()),10);
  assert.equal(red.neutral,null);
  assert.ok(flags(red).includes("channel clipping"));
  const cool=pictureStats(new Uint8Array(Array(60).fill([128,135,151]).flat()),10);
  assert.ok(whiteBalance(cool,1).temperature>0);
  assert.throws(()=>pictureStats(new Uint8Array(8),3));
  assert.equal(TOOL_METHODS.editor_visual_check,"visualCheck");
  assert.ok(PROJECT_METHODS.has("visualCheck"));
});

test("editable portrait correction can be saved and reused without copying detail or compounding retries",()=>{
  let p=fixture();
  for(const code of [portraitShader,detailShader,portraitShader]){
    const params:Record<string,number>=code===portraitShader?{protection:.37,strength:.65}:{denoise:.7,sharpen:.1};
    p=edit(p,replaceLook(p,p.clips[0],code,params));
  }
  assert.equal(p.clips[0].effects?.length,2);
  p=edit(p,{type:"gradeSave",clipId:"a",name:"Soft"});
  p=edit(p,{type:"gradeApply",gradeId:p.grades![0].id,clipIds:["b"]});
  validate(JSON.parse(JSON.stringify(p)));
  assert.equal(p.clips[1].effects?.length,1);
  assert.equal(p.clips[1].effects![0].code,portraitShader);
  assert.equal(p.clips[1].effects![0].params.protection,.37);
  p.clips[0].effects![0].keys=[{at:0,params:{protection:.5}}];
  assert.throws(()=>replaceLook(p,p.clips[0],portraitShader,{}),/animated/);
});

test("matte retry rejects empty or unstable alternatives and mixes soft borders",()=>{
  const mask=Uint8Array.of(0,80,255,255);
  assert.ok(matteQuality(mask).retry);
  combineMattes(mask,new Uint8Array(4));
  assert.equal(mask[1],80);
  combineMattes(mask,Uint8Array.of(0,100,255,255));
  assert.deepEqual([...mask],[0,90,255,255]);
  assert.equal(matteQuality(Uint8Array.of(0,0,255,255),.5).retry,false);
  assert.equal(matteQuality(Uint8Array.of(0,0,255,255),.7).retry,true);
});

test("tracker recovers a fast jump, refuses disappearance and limits overscan",()=>{
  const raw=new Uint8Array(192*108*3);
  const box={x:40/192,y:40/108,width:20/192,height:20/108};
  for(let n=0;n<2;n++)for(let y=40;y<60;y++)for(let x=40;x<60;x++)
    raw[192*(108*n+y)+x+n*24]=(x*51+y*23)%256;
  const keys=trackCentres(raw.subarray(0,192*108*2),box,20000,1e6/24);
  assert.equal(keys[1].params.cx,74/192);
  assert.equal(keys[1].at,61667);
  assert.throws(()=>trackCentres(raw,box,0),/target/);
  const smooth=stabilizer(keys);
  assert.equal(smooth.margin,.0625);
  assert.equal(smooth.keys[1].params.dx,.0625);
  keys[1].params.cx=.9;
  assert.throws(()=>stabilizer(keys),/shake/);
});

import { smoothTrack } from "../apps/desktop/track-mask";

test("small tracking jitter is smoothed without delaying the first or final key or smearing jumps",()=>{
  const path=[.1,.14,.14,.5,.54].map((cx,i)=>({at:i*100000,params:{cx,cy:.5}}));
  const cleaned=smoothTrack(path);
  assert.deepEqual(cleaned.map(k=>k.params.cx),[.1,.13,.14,.5,.54]);
  assert.deepEqual(cleaned.map(k=>k.at),path.map(k=>k.at));
});

import {W,H,HZ,analysePicture,analyseRhythm,compareReference} from "../packages/project-core/reference";
import {copyGrade} from "../packages/project-core/grade";
import {reference} from "../apps/desktop/reference";

test("reference identifies cuts, motion and representative times without inventing pacing for stills",()=>{
  const size=W*H*3;
  const frames=new Uint8Array(size*24);
  frames.fill(218,size*8,size*16);
  const p=analysePicture(frames,500000,3500000);
  assert.deepEqual(p.cutTimes,[1500000,2500000]);
  assert.equal(p.medianShotUs,1000000);
  assert.equal(p.shots.length,3);
  for(const shot of p.shots)assert.ok(shot.inspect>=shot.start&&shot.inspect<shot.end);
  const still=analysePicture(frames.subarray(0,size),0,0,true);
  assert.equal(still.medianShotUs,null);
  assert.deepEqual(still.palette,Array(5).fill("#000000"));
  assert.throws(()=>analysePicture(frames.subarray(1),0,10));
  const slide=new Uint8Array(size*4);
  for(let k=0;k<4;k++)for(let j=0;j<H*W;j++){
    const x=j%W-k*2,y=Math.floor(j/W);
    const v=Math.floor(125+46*Math.sin(.37*x+.21*y)+42*Math.sin(.8*x-.5*y));
    slide.fill(v,k*size+3*j,k*size+3*j+3);
  }
  assert.equal(analysePicture(slide,0,500000).shots[0].motion,"right");
});

test("rhythm estimates a recurring pulse, keeps offsets and does not guess from silence",()=>{
  const audio=new Int16Array(HZ*5);
  assert.equal(analyseRhythm(audio,0)?.pulseBpm,null);
  assert.equal(analyseRhythm(new Int16Array(3),0),null);
  for(let i=HZ/4;i<audio.length;i+=HZ/2)audio.fill(24000,i,i+120);
  const result=analyseRhythm(audio,2000000)!;
  assert.equal(result.pulseBpm,120);
  assert.equal(result.onsets[0],2250000);
  assert.equal(result.onsets.length,10);
});

test("candidate minus reference, bounded creative curves and neutral self-comparison",()=>{
  const still=(value:number)=>({picture:analysePicture(new Uint8Array(W*H*3).fill(value),0,0,true),start:0,end:0,still:true,audio:null});
  const d=compareReference(still(40),still(175));
  assert.equal(d.median,135);
  assert.equal(d.shotUs,null);
  assert.ok(d.hints?.length);
  assert.deepEqual(compareReference(still(40),still(40)).hints,[]);
  for(const pts of Object.values(d.suggestedCurves!)){
    for(const [x,y] of pts)assert.ok(Math.abs(x-y)<.12);
  }
  const saved=edit(fixture(),{type:"gradeSave",name:"Test",curves:d.suggestedCurves});
  validate(edit(saved,{type:"gradeApply",gradeId:saved.grades![0].id,clipIds:["a"]}));
  assert.throws(()=>compareReference(still(40),{...still(40),picture:null}));
});

test("direction is portable data, source revision pinned, destination independent",async()=>{
  const source=edit(fixture(),{type:"gradeSave",direction:"  Hold on breath.  ",name:"Warm",params:{temperature:.3}});
  const g=source.grades![0],req={sourceRevision:source.revision,gradeId:g.id};
  const response=await reference({project:source} as ProjectStore,source.id,{revision:source.revision,saved:true});
  assert.equal(response.looks![0].direction,"Hold on breath.");
  assert.equal(response.looks![0].copy.sourceProjectId,source.id);
  const dest=fixture();
  const copied=edit(dest,copyGrade(source,req));
  assert.notEqual(copied.grades![0].id,g.id);
  assert.deepEqual(copied.clips,dest.clips);
  copied.grades![0].params.temperature=.1;
  assert.equal(g.params.temperature,.3);
  assert.throws(()=>edit(copied,copyGrade(source,req)),/exists/);
  assert.throws(()=>copyGrade(source,{...req,sourceRevision:0}),/updated/);
  assert.throws(()=>copyGrade(source,{...req,gradeId:"bogus"}),/not found/);
  assert.throws(()=>edit(dest,{type:"gradeSave",name:"X",direction:"x".repeat(2001)}));
  const notes=edit(dest,{type:"gradeSave",name:"X",direction:"Let the subject set the pace."});
  validate(JSON.parse(JSON.stringify(notes)));
  await assert.rejects(reference({project:source} as ProjectStore,source.id,{revision:0,saved:true}),/Refresh/);
  await assert.rejects(reference({project:source} as ProjectStore,source.id,{revision:source.revision,assetId:"outside"}),/imported/);
});

test("cadence aligns relative windows, penalizes extra cuts, and patch errors explain the payload",()=>{
  const rgb=new Uint8Array(W*H*3*16);
  const video=(start:number)=>({start,end:start+2e6,still:false,audio:null,picture:analysePicture(rgb,start,start+2e6)});
  rgb.fill(255,W*H*3*8);
  const ref=video(5e6);
  rgb.fill(255,0,W*H*3*4);
  const candidate=video(0);
  assert.deepEqual(compareReference(ref,candidate).cadence,{withinOneSample:1,missing:0,extra:1,medianOffsetUs:0});
  assert.equal(compareReference(candidate,ref).cadence?.missing,1);
  assert.throws(()=>edit(fixture(),{type:"patch",id:"a"} as Command),/value object/);
});

test("agent canvas and layout mistakes explain the nested fields and cannot consume a revision",()=>{
  const p=fixture();
  for(const [bad,pattern] of [
    [{type:"canvas",width:640,height:360,fps:24},/value.*width/],
    [{type:"layoutStyle",padding:0},/value.*padding/],
    [{type:"layoutAdd",kind:"camera"},/layout.*start/],
    [{type:"gradeSave",name:"Violet",params:{saturation:1.1}},/colour effect/]
  ] as const)assert.throws(()=>edit(p,bad as unknown as Command),pattern);
  const sized=edit(p,{type:"canvas",value:{width:640,height:360,fps:24}});
  assert.equal(sized.canvas.width,640);
  assert.equal(sized.revision,p.revision+1);
});

test("reference audio compares total channel power across mono, centre-panned stereo and opposing polarity",()=>{
  const mono=new Int16Array(HZ).fill(12000);
  const stereo=new Int16Array(HZ*2).fill(Math.round(12000/Math.SQRT2));
  const expected=analyseRhythm(mono,0)!.rmsHighDb;
  assert.ok(Math.abs(analyseRhythm(stereo,0,2)!.rmsHighDb-expected)<.01);
  for(let i=0;i<stereo.length;i+=2)stereo[i]*=-1;
  assert.ok(Math.abs(analyseRhythm(stereo,0,2)!.rmsHighDb-expected)<.01);
});

import { staticGrade } from "../packages/motion/static-grade";

test("static RGB grades preserve alpha and apply the editable instance after master and channel curves",()=>{
  const saved=edit(fixture(),{type:"gradeSave",name:"RGB",curves:{master:[[0,0],[1,.5]],blue:[[0,.25],[1,.75]]}});
  const p=edit(saved,{type:"gradeApply",gradeId:saved.grades![0].id,clipIds:["a"],strength:.8});
  const c=p.clips[0],e=c.effects![0],raw=Uint8Array.of(200,100,0,13,0,0,200,255);
  staticGrade(c,p.grades)!(raw);
  assert.deepEqual([...raw],[120,60,51,13,0,0,131,255]);
  e.params.strength=0;
  const orig=raw.slice();
  staticGrade(c,p.grades)!(raw);
  assert.deepEqual(raw,orig);
  e.params.strength=1;
  e.params.temperature=1;
  const white=Uint8Array.of(100,100,100,0);
  staticGrade(c,p.grades)!(white);
  assert.deepEqual([...white],[100,50,76,0]);
  assert.equal(staticGrade(c),undefined);
  const changes:Partial<typeof e>[] = [{code:e.code+" "},{from:c.in+1},{to:c.in+c.duration},
    {params:{shadows:.2}},{params:{rampIn:200}},{keys:[{at:0,params:{strength:.5}}]}];
  for(const change of changes){
    assert.equal(staticGrade({...c,effects:[{...e,...change}]},p.grades),undefined);
  }
  assert.equal(staticGrade({...c,effects:[e,e]},p.grades),undefined);
});

test("a ranged insert places only the requested take, even with a linked offset and a free slot",()=>{
  const p=fixture();
  const cmd={type:"insert" as const,assetId:"v",trackId:"video",in:ticks(2),start:ticks(8),duration:ticks(1)};
  const single=edit(p,cmd).clips.at(-1)!;
  assert.equal(single.in,ticks(2));
  assert.equal(single.duration,ticks(1));
  assert.equal(edit(p,{...cmd,duration:undefined}).clips.at(-1)!.duration,ticks(18));
  assert.throws(()=>edit(p,{...cmd,duration:0}),/duration/);
  assert.throws(()=>edit(p,{...cmd,in:-1}),/source/);
  assert.throws(()=>edit(p,{...cmd,in:ticks(20)}),/source/);
  p.assets.push({id:"other",name:"Mic",kind:"audio",path:"media/mic.wav",hasAudio:true,offset:ticks(2.25),duration:ticks(10)});
  const both=edit(p,{...cmd,start:ticks(4),free:true,with:["other"]}).clips.slice(-2);
  assert.equal(both[0].start,ticks(8));
  assert.equal(both[1].start,ticks(8.25));
  assert.equal(both[1].duration,ticks(.75));
  assert.equal(both[1].linkId,both[0].linkId);
  const early=edit(p,{...cmd,with:["other"],in:ticks(5)}).clips.at(-1)!;
  assert.equal(early.in,ticks(2.75));
  assert.equal(early.duration,ticks(1));
  assert.throws(()=>edit(p,{...cmd,with:["other"],in:0}),/overlap/);
  p.assets.push({id:"photo",name:"Still",kind:"image",path:"media/p.png",hasAudio:false,duration:0});
  const still={...cmd,assetId:"photo",in:0,duration:ticks(7)};
  assert.equal(edit(p,still).clips.at(-1)!.duration,ticks(7));
  assert.throws(()=>edit(p,{...still,in:1}),/stills/);
  assert.throws(()=>edit(p,{...cmd,duration:ticks(19)}),/past the source/);
  assert.equal(p.clips.length,2);
});

test("processing alone does not imply a voice is on the timeline, including after undo",()=>{
  const p=fixture();
  assert.equal(voicePlacement(p,"v","voice").state,"missing");
  p.assets.push({id:"voice",name:"clean",kind:"audio",duration:ticks(20),path:"media/voice.wav",hasAudio:true,
    processed:{sourceId:"v",stem:"voice",action:"level",run:"run",fingerprint:"v",humHz:0}});
  assert.equal(voicePlacement(p,"v","voice").state,"unplaced");
  const applied=edit(p,{type:"audioApply",clipIds:["a"],voiceId:"voice"});
  const report=voicePlacement(applied,"v","voice");
  assert.equal(report.state,"placed");
  assert.equal(report.unmutedOriginals,1);
  assert.equal(report.voiceClips,1);
  applied.tracks.at(-1)!.muted=true;
  assert.equal(voicePlacement(applied,"v","voice").state,"muted");
  assert.equal(voicePlacement(p,"v","voice").state,"unplaced");
});

test("audio jobs isolate grants, cancel independently and recheck an approval when queued work starts", async () => {
  const slots = new MediaSlots();
  let release!: () => void;
  const blocked = slots.run(() => new Promise<void>(resolve => { release = resolve; }));
  const service = new AudioProcessing(slots);
  const project = fixture();
  let reads = 0;
  const store = { project, assetPath: async () => { reads++; return "package.json"; } } as unknown as ProjectStore;
  const req = { action: "denoise" as const, assetId: "v", revision: project.revision };
  let revoked = false;
  const check = () => { if (revoked) throw Error("revoked"); };
  const first = await operationScope.run({ check }, () => service.request(store, req, "one"));
  const second = await service.request(store, req, "two");
  assert.ok("id" in first && "id" in second);
  assert.notEqual(first.id, second.id);
  for (const action of ["status", "cancel"] as const) {
    await assert.rejects(service.request(store, { action, jobId: first.id }, "two"), /not found/);
    await assert.rejects(service.request(store, { action, jobId: first.id }), /not found/);
  }
  await service.request(store, { action: "cancel", jobId: second.id }, "two");
  revoked = true;
  release();
  await blocked;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.active(project.id), false);
  assert.equal((await service.request(store, { action: "status", jobId: first.id }, "one")).state, "failed");
  assert.equal((await service.request(store, { action: "status", jobId: second.id }, "two")).state, "cancelled");
  service.revoke("one");
  await assert.rejects(service.request(store, { action: "status", jobId: first.id }, "one"), /not found/);
  assert.equal(reads, 2);
});

test("a processed voice keeps existing captions visible and retimes them with the picture", () => {
  const p = edit(fixture(), { type: "captions" });
  p.assets.push({ id: "clean", name: "clean", path: "media/clean.wav", kind: "audio", hasAudio: true, duration: ticks(20),
    processed: { sourceId: "v", stem: "voice", run: "r", action: "denoise", humHz: 0, fingerprint: "v" } });
  const next = edit(p, { type: "audioApply", clipIds: ["a"], voiceId: "clean" });
  assert.deepEqual(captionSegments(next).map(c => c.text), ["ten"]);
  assert.equal(next.captions![0].id, p.captions![0].id);
  const moved = edit(next, { type: "patch", id: "a", value: { start: ticks(8) } });
  assert.equal(captionSegments(moved)[0].start, ticks(8.5));
});

test("a word spanning a through cut appears once per placement in generated captions", () => {
  const p = createProject();
  const take = edit(p, { type: "import", assets: [
    { id: "av", kind: "video", hasAudio: true, name: "av", path: "media/av.mp4", duration: ticks(4) },
  ] });
  take.transcript.push({ id: "word", assetId: "av", text: "button", start: ticks(1.8), end: ticks(2.3) });
  const repeated = edit(take, { type: "insert", assetId: "av", start: ticks(4) });
  const split = edit(repeated, { type: "split", id: repeated.clips[0].id, at: ticks(2) });
  const result = edit(split, { type: "captions" });
  assert.deepEqual(captionSegments(result).map(c => [c.text, c.start]), [["button", ticks(2)], ["button", ticks(5.8)]]);
  assert.equal(timelineTranscript(result).length, 3);
});

import { editDetails } from "../apps/desktop/agent-production";
import { transcriptRange } from "../apps/desktop/agent-discovery";
import { subjectBackground } from "../apps/desktop/visual-check";
import { CutoutService } from "../apps/desktop/cutout-service";
import { cutoutPath, sourceKey } from "../packages/project-core/cutout";
import { checkOperation } from "../packages/project-core/operation-scope";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

function cleaned(repeat = false) {
  const p = fixture();
  if (repeat) p.clips[1].in = p.clips[0].in;
  else p.clips.pop();
  p.assets.push({ id:"voice", name:"Voice", kind:"audio", path:"media/voice.wav", duration:ticks(20), hasAudio:true,
    processed:{sourceId:"v",stem:"voice",action:"denoise",run:"one",humHz:0,fingerprint:"v"} });
  return edit(edit(p,{type:"captions"}),{type:"audioApply",voiceId:"voice",clipIds:p.clips.map(c=>c.id)});
}

test("a transcript occurrence cuts only the selected cleaned placement", () => {
  const p = cleaned(true);
  const words = transcriptRange(p,{start:0,end:ticks(8)}).words;
  assert.equal(words.length,2);
  const cut = edit(p,{type:"cutWords",ids:[words[1].key]});
  assert.deepEqual(timelineTranscript(cut).map(w=>w.start),[ticks(.5)]);
  assert.deepEqual(captionSegments(cut).map(c=>c.text),["ten"]);
  assert.equal(timelineTranscript(p).length,2);
});

test("a second cleanup still uses the original speech and captions", () => {
  const p = cleaned(), voice = p.assets[1];
  p.assets.push({...voice,id:"normalized",path:"media/normalized.wav",processed:{...voice.processed!,sourceId:"voice",action:"normalize"}});
  const q = edit(p,{type:"audioApply",voiceId:"normalized",clipIds:[p.clips[1].id]});
  assert.deepEqual(captionSegments(q).map(c=>c.text),["ten"]);
  assert.equal(timelineTranscript(q).length,1);
});

test("a fresh session can refine a generated background mask without reading its source", () => {
  const p = fixture();
  p.assets.push({...p.assets[0],id:"matte",path:"media/matte.webm",cutoutFor:"v"});
  const blurred = edit(p,subjectBackground(p,{clipId:"a",matteId:"matte",mode:"blur"}));
  const details = editDetails(JSON.parse(JSON.stringify(blurred)),{revision:blurred.revision,clipIds:["a"]});
  const mask = details.clips[0].effects![0].masks![0];
  assert.ok(mask.id && !("source" in mask));
  const changed = edit(blurred,{type:"maskUpdate",id:mask.id,value:{softness:.23}});
  assert.equal(changed.clips[0].effects![0].masks![0].softness,.23);
  assert.equal(blurred.clips[0].effects![0].masks![0].softness,.06);
});

test("replacing cleaned footage routes the new audio and carries or clears generated captions", () => {
  const p = cleaned(), asset = {...p.assets[0],id:"new",path:"media/new.mov"};
  const replacements = [{from:"v",asset}];
  const q = edit(p,{type:"replaceMedia",replacements,transcript:"carry"});
  assert.deepEqual(q.clips.filter(c=>!c.muted).map(c=>c.assetId),["new"]);
  assert.deepEqual(captionSegments(q).map(c=>[c.text,c.start]),[["ten",ticks(.5)]]);
  const cleared = edit(p,{type:"replaceMedia",replacements,transcript:"clear"});
  assert.deepEqual(captionSegments(cleared),[]);
  assert.throws(()=>edit(p,{type:"replaceMedia",replacements:[{from:"v",asset:{...asset,hasAudio:false}}],transcript:"carry"}),/audio/);
  const kept = edit(p,{type:"replaceMedia",replacements:[{from:"v",asset,keepVoice:true}],transcript:"carry"});
  assert.deepEqual(kept.clips.map(c=>c.assetId),["new","voice"]);
  assert.deepEqual(captionSegments(kept).map(c=>c.text),["ten"]);
  assert.deepEqual(p.clips.map(c=>c.assetId),["v","voice"]);
});

test("shared cutout registration survives one approval loss and stops on the last", async t => {
  const p = fixture(), dir = await fs.mkdtemp(path.join(os.tmpdir(),"cutout-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file = path.join(dir,"source");
  await fs.writeFile(file,"source");
  const output = path.join(dir,cutoutPath(p.assets[0],"edge5-"+sourceKey(p.assets[0],await fs.stat(file))));
  await fs.mkdir(path.dirname(output),{recursive:true});
  await fs.writeFile(output,"cached matte");
  for (const revokeBoth of [false,true]) {
    let saves=0, reads=0, started!:()=>void, resume!:()=>void;
    const entering = new Promise<void>(resolve=>{started=resolve}), gate = new Promise<void>(resolve=>{resume=resolve});
    const service = new CutoutService({workerPath:"",executable:"",scratch:dir,modelDir:dir,onChange(){}});
    const store = {directory:dir,snapshot:()=>p,assetPath:async()=>file,
      async readMedia(){reads++;return {...p.assets[0],id:"matte"};},
      async commit(){started();await gate;checkOperation();saves++;}};
    const revoked = new Set<string>();
    const request = (owner:string)=>operationScope.run({check(){if(revoked.has(owner)) throw Error("revoked");}},
      ()=>service.start(store,"v",false,owner));
    const first = request("A");
    await entering;
    const second = request("B");
    service.detach("A");
    if (revokeBoth) revoked.add("B");
    resume();
    const [a,b] = await Promise.allSettled([first,second]);
    assert.equal(a.status,"rejected");
    assert.equal(b.status,revokeBoth?"rejected":"fulfilled");
    assert.equal(saves,revokeBoth?0:1);
    assert.equal(reads,1);
  }
});

test("legacy voice-only words survive reopening and never double with source words",()=>{
  const p = legacyCleaned();
  assert.deepEqual(captionSegments(p).map(c=>c.text),["ten"]);
  p.transcript.push({...p.transcript[0],assetId:"v",id:"original"});
  assert.deepEqual(timelineTranscript(p).map(w=>w.id),["original"]);
});

test("a replacement rejects unlinked cleaned audio and can be processed again",()=>{
  const p = cleaned(), asset = {...p.assets[0],id:"new",path:"media/new.mov"};
  const cmd: Command = {type:"replaceMedia",replacements:[{from:"v",asset}],transcript:"carry"};
  const q = edit(p,cmd);
  q.assets.push({...p.assets[1],id:"fresh",path:"media/fresh.wav",processed:{...p.assets[1].processed!,sourceId:"new"}});
  const clean = edit(q,{type:"audioApply",voiceId:"fresh",clipIds:[q.clips[1].id]});
  assert.deepEqual(captionSegments(clean).map(c=>c.text),["ten"]);
  assert.deepEqual(clean.clips.filter(c=>!c.muted).map(c=>c.assetId),["fresh"]);
  p.clips[1].linkId=null;
  assert.throws(()=>edit(p,cmd),/separately/);
});

import { TranscriptionQueue } from "../apps/desktop/transcription-queue";

function legacyCleaned() {
  const p = cleaned();
  p.transcript[0].assetId = "voice";
  p.captions![0].assetId = "voice";
  return p;
}

test("missing speech requests leave existing voice-only captions and word IDs alone",async()=>{
  const project = legacyCleaned();
  let models = 0;
  const q = new TranscriptionQueue({viewFor:async()=>({project} as ProjectStore),emit(){},
    resolveModel:async()=>{models++;return null;},transcribe:async()=>assert.fail("already transcribed")});
  for (const id of ["v","voice"]) {
    const result = await q.enqueue(project.id,[id],{onlyMissing:true,owner:"agent"});
    assert.equal(result.queued,0);
  }
  assert.equal(models,0);
  assert.deepEqual(captionSegments(project).map(c=>c.text),["ten"]);
});

test("replacement carries legacy voice words once, clears stale cues, or keeps the old soundtrack",()=>{
  const p = legacyCleaned(), asset = {...p.assets[0],id:"new",path:"media/new.mov"};
  const swap = (transcript:"carry"|"clear",keepVoice=false) =>
    edit(p,{type:"replaceMedia",replacements:[{from:"v",asset,keepVoice}],transcript});
  const q = swap("carry");
  assert.deepEqual(q.transcript.map(w=>[w.assetId,w.id]),[["new","w"]]);
  assert.deepEqual(captionSegments(q).map(c=>[c.assetId,c.text]),[["new","ten"]]);
  const cleared = swap("clear");
  assert.deepEqual(cleared.transcript,[]);
  assert.deepEqual(cleared.captions,[]);
  assert.deepEqual(captionSegments(swap("carry",true)),captionSegments(p));
});

test("legacy replacement and undo preserve linked captions across a project save",async t=>{
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"voice-undo-")));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const setup = new ProjectStore();
  await setup.setWorkspace(root);
  await setup.create("Legacy");
  const p = legacyCleaned();
  p.id = setup.project!.id;
  await fs.writeFile(path.join(setup.directory,"project.nami.json"),JSON.stringify(p));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  await store.open(p.id);
  const original = captionSegments(store.project!);
  const asset = {...p.assets[0],id:"new",path:"media/new.mov"};
  for(const transcript of ["carry","clear"] as const) {
    const changed = await store.commit({type:"replaceMedia",replacements:[{from:"v",asset}],transcript},store.project!.revision);
    assert.deepEqual(captionSegments(changed).map(c=>c.assetId),transcript==="carry"?["new"]:[]);
    const restored = await store.history("undo",changed.revision);
    assert.deepEqual(captionSegments(restored),original);
    assert.deepEqual(restored.transcript,p.transcript);
  }
});

import { transcriptSources, laneTranscription, sourceStatus } from "../apps/desktop/renderer/transcript-status";
import { replacementVoices } from "../packages/project-core/replace-media";

function audibleOriginal() {
  const p = legacyCleaned();
  p.clips = p.clips.filter(c => c.assetId === "v");
  p.clips[0].muted = false;
  p.captions = [];
  return p;
}

test("an audible original reads unplaced voice words once, without retranscription",async()=>{
  const project = audibleOriginal();
  const q = new TranscriptionQueue({viewFor:async()=>({project} as ProjectStore),emit(){},
    resolveModel:async()=>assert.fail("already transcribed"),transcribe:async()=>assert.fail()});
  assert.equal((await q.enqueue(project.id,["v"],{onlyMissing:true,owner:"agent"})).queued,0);
  const words = transcriptRange(project,{start:0,end:ticks(4)}).words;
  assert.deepEqual(words.map(w=>[w.key,w.text,w.start]),[["a-w","ten",ticks(.5)]]);
  assert.equal(timelineTranscript(project,["v","voice"]).length,1);
  assert.deepEqual(transcriptSources(project).map(s=>[s.id,s.transcribed,s.count]),[["v",true,1]]);
  assert.deepEqual(laneTranscription(project,"video").todo,[]);
  const row = transcriptSources(project)[0];
  const queue = {active:null,queued:[{assetId:"voice",projectId:project.id,name:"Voice"}],errors:{}};
  assert.equal(sourceStatus(row,queue,[],true),"queued");
  const capped = edit(project,{type:"captions",assetId:"v"});
  const recapped = edit(capped,{type:"captions",assetIds:["voice","v"]});
  assert.deepEqual(captionSegments(recapped).map(c=>[c.clipId,c.text,c.start]),[["a","ten",ticks(.5)]]);
  const moved = edit(recapped,{type:"patch",id:"a",value:{start:ticks(2)}});
  assert.deepEqual(captionSegments(moved).map(c=>c.start),[ticks(2.5)]);
  assert.equal(timelineTranscript(edit(capped,{type:"cutWords",ids:[words[0].key]})).length,0);
  assert.deepEqual(project.transcript,capped.transcript);
});

test("a replacement finds legacy words even when the cleaned clip is unplaced",()=>{
  const p = audibleOriginal(), asset = {...p.assets[0],id:"new",path:"media/new.mov"};
  assert.equal(replacementVoices(p,"v",asset).words,true);
  const capped = edit(p,{type:"captions",assetId:"v"});
  const replacements = [{from:"v",asset}];
  const kept = edit(capped,{type:"replaceMedia",replacements,transcript:"carry"});
  assert.deepEqual(captionSegments(kept).map(c=>[c.assetId,c.text]),[["new","ten"]]);
  const cleared = edit(capped,{type:"replaceMedia",replacements,transcript:"clear"});
  assert.deepEqual(captionSegments(cleared),[]);
  assert.deepEqual(timelineTranscript(cleared),[]);
});

test("a sibling cleanup shares the sole voice transcript, never a music stem",()=>{
  const p = audibleOriginal(), voice = p.assets[1];
  p.assets.push({...voice,id:"other",path:"media/other.wav"},
    {...voice,id:"music",path:"media/music.wav",processed:{...voice.processed!,stem:"music"}});
  p.transcript.push({...p.transcript[0],assetId:"music",id:"song",text:"song"});
  const next = edit(p,{type:"audioApply",clipIds:["a"],voiceId:"other"});
  assert.deepEqual(timelineTranscript(next).map(w=>w.text),["ten"]);
  assert.deepEqual(timelineTranscript(next,["music"]),[]);
});

test("different unplaced voice transcripts require a choice, independent of asset order",async()=>{
  const project = audibleOriginal();
  project.assets.push({...project.assets[1],id:"other",path:"media/other.wav"});
  project.transcript.push({...project.transcript[0],assetId:"other",id:"w2",text:"eleven"});
  const queue = new TranscriptionQueue({viewFor:async()=>({project} as ProjectStore),emit(){},
    resolveModel:async()=>assert.fail(),transcribe:async()=>assert.fail()});
  const asset = {...project.assets[0],id:"new",path:"media/new.mov"};
  for (const order of [project.assets,[...project.assets].reverse()]) {
    project.assets = order;
    await assert.rejects(queue.enqueue(project.id,["v"],{onlyMissing:true}),/different transcripts/);
    assert.equal((await queue.enqueue(project.id,["v"],{onlyMissing:true,auto:true})).queued,0);
    assert.deepEqual(timelineTranscript(project),[]);
    const chosen = edit(project,{type:"audioApply",clipIds:["a"],voiceId:"other"});
    assert.deepEqual(timelineTranscript(chosen).map(w=>w.text),["eleven"]);
    assert.match(replacementVoices(project,"v",asset).problems[0],/Multiple transcripts/);
  }
});

test("captions count all contiguous pieces of a word without combining separate fragments", () => {
  let p = edit(createProject(), {type:"import", assets:[
    {id:"av",kind:"video",hasAudio:true,name:"av",path:"media/av.mp4",duration:ticks(2)},
  ]});
  p.transcript.push({id:"word",assetId:"av",text:"send",start:400000,end:640000});
  for (const at of [560000,480000]) p = edit(p,{type:"split",id:p.clips.find(c=>c.start===0)!.id,at});
  const result = edit(p,{type:"captions"});
  assert.deepEqual(captionSegments(result).map(c=>c.text),["send"]);
  assert.equal(timelineTranscript(result).length,3);
  // Removing the middle audio leaves two separate fragments below the threshold.
  p.clips = p.clips.filter(c=>c.start!==480000);
  assert.throws(()=>edit(p,{type:"captions"}),/short word fragments/);
});

test("cutout polls share one download decision and recheck access before downloading", { timeout: 10000 }, async t => {
  const p = fixture(), dir = await fs.mkdtemp(path.join(os.tmpdir(), "model-check-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "source");
  await fs.writeFile(file, "source");
  const store = { directory: dir, snapshot: () => p, assetPath: async () => file,
    async readMedia() { throw Error("unexpected import"); }, async commit() {} };
  for (const decision of ["cancel", "revoke", "allow", "installed"]) {
    let prompts = 0, downloads = 0, checks = 0, valid = true;
    let decide!: (answer: boolean) => void, prompted!: () => void, failed!: () => void;
    const answering = new Promise<boolean>(resolve => { decide = resolve; });
    const shown = new Promise<void>(resolve => { prompted = resolve; });
    const stopped = new Promise<void>(resolve => { failed = resolve; });
    const slots = new MediaSlots();
    const service = new CutoutService({ slots, workerPath: "", executable: "", scratch: dir, modelDir: dir,
      onChange() { if (service.list()[0].state === "failed") failed(); },
      model: {
        async ready() { checks++; return decision === "installed"; },
        async confirmDownload() { prompts++; prompted(); return answering; },
        async download() { downloads++; throw Error("simulated network failure"); },
      },
    });
    const session = {};
    const poll = (caller = session) => service.request(caller, 1, store, "v", "owner", "Test agent", () => {
      if (!valid) throw Error("revoked");
    });
    assert.equal(poll().awaitingApproval, false);
    const other = {};
    assert.equal(poll(other).denied, false);
    if (decision !== "installed") {
      await shown;
      assert.ok(poll().awaitingApproval);
      assert.ok(poll(other).awaitingApproval);
      await slots.run(async () => {}); // A pending decision cannot block unrelated work.
      assert.equal(downloads, 0);
      valid = decision !== "revoke";
      decide(decision !== "cancel");
    }
    // The installed case reaches the invalid fixture's media probe without a download.
    await stopped;
    assert.equal(checks, 1);
    assert.equal(prompts, decision === "installed" ? 0 : 1);
    assert.equal(downloads, decision === "allow" ? 1 : 0);
    if (valid) {
      const result = poll();
      assert.equal(result.job.state, "failed");
      assert.equal(result.awaitingApproval, false);
      assert.equal(result.denied, decision === "cancel");
      assert.equal(poll(other).denied, result.denied);
    } else assert.throws(() => poll(), /revoked/);
  }
});

test("a cached cutout skips even the model readiness check", async t => {
  const p = fixture(), dir = await fs.mkdtemp(path.join(os.tmpdir(), "cached-matte-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const asset = p.assets[0], file = path.join(dir, "source");
  await fs.writeFile(file, "source");
  const cached = cutoutPath(asset, "edge5-" + sourceKey(asset, await fs.stat(file)));
  p.assets.push({ ...asset, id: "cached", path: cached, cutoutFor: asset.id });
  const service = new CutoutService({ workerPath: "", executable: "", scratch: dir, modelDir: dir,
    onChange() {}, model: { async ready() { throw Error("unexpected model check"); },
      async confirmDownload() { throw Error("unexpected prompt"); }, async download() { throw Error("unexpected download"); } } });
  const store = { directory: dir, snapshot: () => p, assetPath: async () => file,
    async readMedia() { throw Error("unexpected import"); }, async commit() {} };
  assert.equal((await service.start(store, "v", false, "owner")).resultId, "cached");
});

test("a textured target can turn, grow and reappear after two missing frames", () => {
  const width=192, height=108, count=32;
  const raw = new Uint8Array(width*height*count).fill(32);
  const box={x:38/width,y:42/height,width:24/width,height:24/height};
  for (let n=0;n<count;n++) {
    if (n===12 || n===13) continue;
    const a=n*Math.PI/90, scale=1+n/80;
    for(let y=-24;y<=24;y++) for(let x=-24;x<=24;x++) {
      const u=(x*Math.cos(a)+y*Math.sin(a))/scale, v=(y*Math.cos(a)-x*Math.sin(a))/scale;
      if(Math.abs(u)<12 && Math.abs(v)<12)
        raw[(n*height+54+y)*width+50+2*n+x]=Math.round(135+48*Math.sin(u*.84)+42*Math.cos(v*.58)+28*Math.cos((v-u)*.37));
    }
  }
  const keys=trackCentres(raw,box,0,1e6/30);
  assert.equal(keys.length,count);
  assert.ok(Math.abs(keys.at(-1)!.scale!-1.39)<.12);
  assert.throws(()=>trackCentres(raw,box,0,1e6/30,false),/target/);
  for(const [n,k] of keys.entries()){
    assert.ok(Math.hypot(k.params.cx*width-(50+2*n), k.params.cy*height-54)<1.6, "drift at frame "+n);
  }
  assert.throws(()=>trackCentres(raw.subarray(0,width*height*14),box,0,1e6/30),/target/);
});

test("a second identical feature must not silently hijack the path",()=>{
  const raw=new Uint8Array(192*108*2);
  for(const [n,x0] of [[0,50],[1,39],[1,61]])
    for(let y=-8;y<=8;y++) for(let x=-8;x<=8;x++)
      raw[192*(108*n+54+y)+x0+x]=(x*51+y*23+124)&255;
  assert.throws(()=>trackCentres(raw,{x:41/192,y:45/108,width:18/192,height:18/108},0),/ambiguous/);
});

test("matte repairs survive brief occlusion without following a moving edge or freezing a change", () => {
  const side = 16, count = side ** 2;
  const stabilize = matteHistory(side);
  const frame = (value: number, grey: number) => {
    const alpha = Buffer.alloc(count, value);
    stabilize(alpha, Buffer.alloc(count * 3, grey));
    return alpha[127];
  };
  for (let n = 0; n < 15; n++) assert.equal(frame(255, 220), 255);
  assert.equal(frame(0, 72), 0, "different colour moves over the old foreground");
  assert.equal(frame(0, 72), 0);
  assert.ok(frame(0, 220) > 225, "fill a transient hole on the returning surface");
  for (let n = 0; n < 16; n++) frame(0, 220);
  assert.equal(frame(0, 220), 0);
  for (let n = 0; n < 15; n++) frame(0, 220);
  assert.ok(frame(255, 220) < 30, "suppress transient background leakage");
});
