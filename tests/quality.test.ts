import {blockCutFrame,frameTime} from "../packages/project-core/frames";
import {layoutBoundaries,layoutPieces} from "../packages/project-core/layouts";
import {test} from "node:test";
import assert from "node:assert/strict";
import {createProject,apply,ticks} from "../packages/project-core";
import {bedMatch,timelineReview,scanPicture,estimateDelay,WIDTH,HEIGHT} from "../packages/project-core/quality";
import {quality} from "../apps/desktop/quality";
import type {ProjectStore} from "../packages/project-core/store";
import {PROJECT_METHODS,TOOL_METHODS,WRITE_METHODS} from "../packages/mcp/tools";
import {glideStarts,layoutStateAt} from "../packages/project-core/layout-kinds";

function draft(){
  const p=createProject();
  p.assets.push({id:"v",kind:"video",duration:ticks(10),name:"Speaker",path:"media/test.mov",hasAudio:true});
  p.transcript.push({id:"1",assetId:"v",start:ticks(1),end:ticks(1.4),text:"count"},
    {id:"2",assetId:"v",start:ticks(1.4),end:ticks(1.7),text:"welds."});
  return apply(p,{type:"insert",assetId:"v",start:0,trackId:"video"},p.revision);
}
const window={start:0,end:ticks(10)};
test("review is project-bound and read only, with stale and invalid requests rejected",async()=>{
  assert.equal(TOOL_METHODS.editor_quality,"quality");
  assert.ok(PROJECT_METHODS.has("quality")&&!WRITE_METHODS.has("quality"));
  const project=draft(),revision=project.revision,saved=structuredClone(project);
  const store={project,directory:"."} as ProjectStore;
  const render=async()=>{throw Error("unexpected render");};
  await assert.rejects(quality(store,"other",{revision},render),/Refresh/);
  await assert.rejects(quality(store,project.id,{revision:revision+1},render),/Refresh/);
  await assert.rejects(quality(store,project.id,{revision,start:-1},render),/microseconds/);
  await assert.rejects(quality(store,project.id,{revision,compareExportId:"e"},render),/current export/);
  await assert.rejects(quality(store,project.id,{revision,region:{x:.6,y:0,width:.6,height:1}},render),/normalized/);
  assert.deepEqual((await quality(store,project.id,{revision},render)).timeline.findings,[]);
  assert.deepEqual(project,saved);
});

test("manual caption drift, overlap, speed and music are reviewable without touching the edit",()=>{
  const p=draft();
  p.clips[0].speed=.8;
  p.tracks.push({id:"m",name:"Bed",kind:"audio",role:"music"});
  p.assets.push({id:"t",kind:"audio",name:"Bed",duration:ticks(10),hasAudio:true,path:"media/music.wav"});
  p.clips.push({...p.clips[0],id:"bed",trackId:"m",assetId:"t",speed:1});
  p.captions=[{id:"cap",start:ticks(2),duration:ticks(1),text:"Count welds!"},
    {id:"title",start:ticks(2.9),duration:ticks(1),text:"Title"}];
  const report=timelineReview(p,window);
  for(const kind of ["captionTiming","captionOverlap","speechRate","music"])
    assert.ok(report.findings.some(n=>n.kind===kind),kind);
  p.tracks.at(-1)!.muted=true;
  p.captionsEnabled=false;
  assert.deepEqual(timelineReview(p,window).findings.map(v=>v.kind),["speechRate"]);
});

test("a ready voice in Materials, doubled playback and linked drift are distinct",()=>{
  const p=draft();
  p.assets.push({id:"clean",name:"Clean",kind:"audio",path:"media/voice.wav",duration:ticks(10),hasAudio:true,
    processed:{action:"denoise",sourceId:"v",stem:"voice",humHz:0,run:"x",fingerprint:"a"}});
  assert.equal(timelineReview(p,window).findings[0].kind,"originalActive");
  const q=apply(p,{type:"audioApply",voiceId:"clean",clipIds:[p.clips[0].id]},p.revision);
  assert.deepEqual(timelineReview(q,window).findings,[]);
  q.clips[0].muted=false;
  assert.equal(timelineReview(q,window).findings[0].kind,"doubleVoice");
  q.clips[0].muted=true;q.clips[1].start=ticks(.2);
  assert.equal(timelineReview(q,window).findings[0].kind,"linkedSync");
});

test("review surfaces repeated footage, inverted cutouts, tracker steps and narration context",()=>{
  const p=draft(),c=p.clips[0];
  p.assets.push({id:"matte",kind:"video",cutoutFor:"v",name:"Mask",duration:ticks(9),hasAudio:false,path:"media/matte.webm"});
  c.masks=[{id:"mask",mode:"cut",source:{kind:"file",assetId:"matte"},softness:.1,grow:0}];
  c.effects=[{type:"custom",id:"path",from:0,to:ticks(10),params:{},keys:[
    {at:0,params:{cx:.3,cy:.1}},{at:ticks(.1),params:{cx:.9,cy:.2}}]}];
  p.clips.push({...c,id:"echo",muted:true,start:ticks(4),masks:[],effects:[]});
  const report=timelineReview(p,window);
  assert.deepEqual(report.findings.map(n=>n.kind),["matteSource","matteEdge","trackJump","repeat"]);
  assert.equal(report.inspect[0].narration,"count welds.");
});

test("a stationary title region can be found over a moving shot, and black intervals use timeline time",()=>{
  const size=WIDTH*HEIGHT*3,frames=new Uint8Array(8*size);
  for(let i=0;i<6;i++){
    frames.fill(80,i*size,(i+.5)*size);
    frames.fill(i%2?230:45,(i+.5)*size,(i+1)*size);
  }
  const scan=scanPicture(frames,ticks(3),{x:0,y:0,width:1,height:.5});
  assert.deepEqual(scan.intervals,[{kind:"nearStill",start:ticks(3),end:ticks(3.75)},
    {kind:"black",start:ticks(3.75),end:ticks(4)}]);
  assert.equal(scanPicture(frames,0).intervals.length,1);
  assert.ok(scan.colourSteps.length);
  assert.throws(()=>scanPicture(new Uint8Array(0),0));
});

test("a delayed envelope is measurable, quiet or periodic audio has no confident alignment",()=>{
  const x=Array.from({length:200},(_,i)=>-20+9*Math.sin(i*i*.83));
  assert.equal(estimateDelay(x,[...x.slice(-6),...x])?.delayMs,120);
  assert.equal(estimateDelay(x,x.slice(5))?.delayMs,-100);
  assert.equal(estimateDelay(x,x.map(n=>n-4))?.delayMs,0);
  assert.equal(estimateDelay(x,x.map(()=>-100)),null);
  const beat=x.map((_,i)=>i%5?-30:-5);
  assert.equal(estimateDelay(beat,beat),null);
});

test("an aligned bed can be measured under other sound without treating silence as proof",()=>{
  const bed=Float32Array.from({length:8000},(_,i)=>Math.sin(.19*i));
  const speech=Float32Array.from(bed,(_,i)=>Math.cos(.38*i));
  const mixed=Float32Array.from(speech,(v,i)=>v+.5*(bed[i-4]??0));
  assert.ok(bedMatch(bed,mixed)!>.44);
  assert.ok(bedMatch(bed,speech)!<.01);
  assert.equal(bedMatch(bed,new Float32Array(8000)),null);
  assert.equal(bedMatch(bed,mixed.slice(0,3000)),null);
});

test("an automatic return from a finished camera insert never fades up from wallpaper",()=>{
  const p=draft();
  p.layoutStyle={auto:true,padding:0};
  const insert={...p.clips[0],id:"insert",trackId:"camera",start:ticks(1),duration:ticks(2)};
  p.clips.push(insert);
  p.layouts=[{id:"demo",kind:"camera",start:ticks(1),duration:ticks(2),transitionIn:"cut"}];
  assert.equal(layoutStateAt(p,ticks(3)-1)?.frame.camera.o,1);
  for(const t of [3,3.04,3.2])assert.equal(layoutStateAt(p,ticks(t))?.frame.screen.o,1);
  assert.deepEqual(glideStarts(p,ticks(10)),[]);
  insert.duration=ticks(4);
  assert.equal(layoutStateAt(p,ticks(3.1))?.gliding,true);
});

test("caption batches apply atomically, including on a missing second cue",()=>{
  const p=draft();
  p.captions=[{id:"a",start:0,duration:ticks(1),text:"First"},{id:"b",start:ticks(1),duration:ticks(1),text:"Next"}];
  const run=(id:string)=>apply(p,{type:"batch",commands:[
    {type:"caption",id:"a",value:{text:"One"}},
    {type:"caption",id,value:{text:"Two"}},
  ]},p.revision);
  assert.throws(()=>run("gone"),/Caption not found/);
  assert.equal(p.captions[0].text,"First");
  const next=run("b");
  assert.equal(next.revision,p.revision+1);
  assert.deepEqual(next.captions!.map(c=>c.text),["One","Two"]);
});

test("a caption batch preserves edit order and rejects a bad intermediate cue", () => {
  const p = draft();
  const link = { clipId: p.clips[0].id, assetId: "v", instanceId: p.clips[0].instanceId };
  p.captions = [{ ...link, id: "a", start: 0, duration: ticks(1), text: "First", wordIds: ["1"] }];
  const run = (duration: number) => apply(p, { type: "batch", commands: [
    { type: "caption", id: "a", value: { text: "Changed", duration } },
    { type: "caption", id: "a", value: { duration: ticks(3) } },
  ] }, p.revision);
  assert.throws(() => run(0), /Invalid caption/);
  const next = run(ticks(2));
  assert.deepEqual(next.captions, [{ ...link, id: "a", start: 0, duration: ticks(3), text: "Changed" }]);
  assert.deepEqual(p.captions[0].wordIds, ["1"]);
  assert.equal(p.captions[0].text, "First");
});

test("automatic screen inserts split export geometry on entry and return without layout sections", () => {
  const p = draft();
  p.layoutStyle = { auto: true, padding: 0 };
  const camera = p.clips[0];
  camera.trackId = "camera";
  const start = ticks(2.11), end = ticks(3.73);
  p.clips.push({ ...camera, id: "insert", trackId: "video", start, duration: end - start });
  p.clips.push({ ...camera, id: "music", trackId: "audio", start: ticks(1) });
  const pieces = layoutPieces(p, 0, ticks(4), { origin: 0, fps: 30 });
  assert.deepEqual(pieces.map(v => v.start), [0, start, end]);
  assert.deepEqual(pieces.map(v => layoutStateAt(p, v.at)?.kind), ["camera", "bubble", "camera"]);
  const block = layoutPieces(p, ticks(3.2), ticks(4), { origin: ticks(3.2), fps: 30 });
  assert.deepEqual(block.map(v => v.start), [ticks(3.2), end]);
  p.layoutStyle.auto = false;
  assert.deepEqual(layoutBoundaries(p, 0, ticks(4)), [0, ticks(4)]);
});

test("a cut on a rounded output frame stays on that frame across block boundaries", () => {
  // The Blueprint screen insert starts at frame 5262. Its block starts at 174933333 µs.
  assert.equal(blockCutFrame(175400000, 0, 5248, 30), 14);
  assert.equal(blockCutFrame(175400001, 0, 5248, 30), 15);
  for (const fps of [24, 25, 30, 60]) {
    const range = { start: 123456, end: ticks(10) };
    for (const block of [0, 1, 32, 64]) {
      const t = frameTime(range, fps, block + 7);
      for (const delta of [-1, 0, 1])
        assert.equal(blockCutFrame(t + delta, range.start, block, fps), delta > 0 ? 8 : 7);
    }
  }
});
