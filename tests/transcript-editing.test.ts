import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, ticks, timelineWords, upgradeProject, type Project, type Command } from "../packages/project-core/index";
import { alignExistingWords, parseWhisperWords } from "../packages/project-core/word-alignment";
const edit = (p: Project, c: Command) => apply(p,c,p.revision);
function fixture() {
  let p = edit(createProject("Restore"), {type:"import",assets:[
    {id:"screen",name:"screen.mov",path:"screen.mov",kind:"video",hasAudio:false,duration:ticks(10),width:1280,height:720},
    {id:"mic",name:"mic.wav",path:"mic.wav",kind:"audio",hasAudio:true,duration:ticks(10)},
  ]});
  p = edit(p,{type:"transcript",assetId:"mic",words:[
    {id:"one",assetId:"mic",text:"One",start:ticks(2),end:ticks(3)},
    {id:"two",assetId:"mic",text:"Two",start:ticks(5),end:ticks(6)},
  ]});
  p=edit(p,{type:"layoutAdd",layout:{start:0,duration:ticks(10),name:"Original"}});
  return edit(p,{type:"captions"});
}
const spans = (p: Project) => p.clips.filter(c=>c.assetId==="mic").sort((a,b)=>a.start-b.start).map(c=>[c.start,c.in,c.duration]);
test("deleted fragments restore across tracks after unrelated edits and reopen",()=>{
  let p=edit(fixture(),{type:"cutRange",start:ticks(2),end:ticks(4),ripple:true});
  const cut=p.removedMedia![0]; assert.equal(cut.duration,ticks(2));assert.equal(cut.clips.length,2);
  p=edit(p,{type:"rename",name:"New name"});
  p=edit(p,{type:"wordText",id:"one",text:"Corrected"});
  p=upgradeProject(JSON.parse(JSON.stringify(p)));
  p=edit(p,{type:"restoreMedia",id:cut.id});
  assert.equal(p.name,"New name");assert.equal(p.transcript[0].text,"Corrected");
  assert.deepEqual(spans(p),[[0,0,ticks(2)],[ticks(2),ticks(2),ticks(2)],[ticks(4),ticks(4),ticks(6)]]);
  assert.equal(p.layouts!.reduce((n,l)=>n+l.duration,0),ticks(10));
  assert.ok(p.captions!.some(c=>c.text==="Corrected"&&c.start===ticks(2)));
  assert.equal(p.removedMedia!.length,0);
});
test("adjacent holes remain independently restorable in either order",()=>{
  for(const reversed of [false,true]){
    let p=edit(fixture(),{type:"cutRange",start:ticks(2),end:ticks(4),ripple:true});
    p=edit(p,{type:"cutRange",start:ticks(2),end:ticks(3),ripple:true});
    const ids=p.removedMedia!.map(c=>c.id);if(reversed)ids.reverse();
    for(const id of ids)p=edit(p,{type:"restoreMedia",id});
    const cs=p.clips.filter(c=>c.assetId==="mic").sort((a,b)=>a.start-b.start);
    for(const c of cs) assert.equal(c.start,c.in);
    assert.equal(cs.reduce((n,c)=>n+c.duration,0),ticks(10));
  }
});
test("nested cuts retain child holes and reject unsafe restoration order",()=>{
  let p=edit(fixture(),{type:"cutRange",start:ticks(2),end:ticks(4),ripple:true});
  const child=p.removedMedia![0].id;
  p=edit(p,{type:"cutRange",start:ticks(1),end:ticks(3),ripple:true});
  const parent=p.removedMedia!.find(r=>!r.parentId)!;
  assert.throws(()=>edit(p,{type:"restoreMedia",id:child}),/surrounding/);
  p=edit(p,{type:"restoreMedia",id:parent.id});
  assert.equal(p.removedMedia![0].at,ticks(2));
  p=edit(p,{type:"restoreMedia",id:child});
  for(const c of p.clips) assert.equal(c.start,c.in);
});
test("restoring a filled non-ripple gap rejects without modifying the project",()=>{
  let p=edit(fixture(),{type:"cutRange",start:ticks(2),end:ticks(4),ripple:false});
  const id=p.removedMedia![0].id;
  p=edit(p,{type:"insert",assetId:"mic",start:ticks(2)});
  const before=JSON.stringify(p);
  assert.throws(()=>edit(p,{type:"restoreMedia",id}),/newer media/);
  assert.equal(JSON.stringify(p),before);
});
test("display whitespace changes no timeline, transcript wording, caption or asset data",()=>{
  const p=fixture(),key="word:occurrence:one";
  let q=edit(p,{type:"transcriptSpacing",key,whitespace:"   \n\n "});
  for(const field of ["clips","assets","transcript","captions","layouts"] as const)assert.deepEqual(q[field],p[field]);
  q=upgradeProject(JSON.parse(JSON.stringify(q)));assert.equal(q.transcriptSpacing![key],"   \n\n ");
  assert.throws(()=>edit(q,{type:"transcriptSpacing",key,whitespace:"changed words"}),/spaces/);
  q=edit(q,{type:"transcriptSpacing",key,whitespace:" "});assert.equal(q.transcriptSpacing![key],undefined);
});
test("VAD word offsets repair leading noise while retaining corrected text and IDs",()=>{
  const original=[
    {id:"a",text:"Hello",start:0,end:ticks(3.61)},
    {id:"b",text:"Cal",start:ticks(3.61),end:ticks(7)},
  ];
  const analysis={version:1 as const,method:"silero-vad" as const,duration:ticks(20),quiet:[{start:0,end:ticks(15)}],activity:[{start:ticks(15),end:ticks(20)}]};
  const words=alignExistingWords(original,[{text:"Hello,",start:ticks(15),end:ticks(15.4)},{text:"Kyle",start:ticks(15.5),end:ticks(16)}],analysis);
  assert.deepEqual(words.map(w=>[w.id,w.text,w.start,w.end]),[["a","Hello",ticks(15),ticks(15.4)],["b","Cal",ticks(15.5),ticks(16)]]);
});
test("contraction alignment uses acoustic token offsets, not evenly divided word spans",()=>{
  const original=[{text:"we",start:0,end:1},{text:"are",start:1,end:2}];
  const analysis={version:1 as const,method:"silero-vad" as const,duration:ticks(2),quiet:[],activity:[{start:0,end:ticks(2)}]};
  const parsed=parseWhisperWords({transcription:[{text:" we're",offsets:{from:1000,to:1400},tokens:[
    {text:" we",offsets:{from:200,to:330}},{text:"'re",offsets:{from:330,to:600}},
  ]}]});
  const result=alignExistingWords(original,parsed,analysis);
  assert.equal(result[0].end,ticks(1.13));assert.equal(result[1].start,ticks(1.13));assert.equal(result[1].end,ticks(1.4));
});
test("clip deletion keeps a restorable scoped gap without duplicating unrelated media",()=>{
  let p=fixture();
  const clip=p.clips.find(c=>c.assetId==="mic")!;
  p=edit(p,{type:"link",ids:[clip.id],linked:false});
  const screen=p.clips.find(c=>c.assetId==="screen")!;
  p=edit(p,{type:"remove",id:clip.id});
  const record=p.removedMedia![0];
  assert.equal(record.ripple,false);assert.deepEqual(record.clips.map(c=>c.assetId),["mic"]);
  p=edit(p,{type:"restoreMedia",id:record.id});
  assert.equal(p.clips.filter(c=>c.assetId==="screen").length,1);
  assert.equal(p.clips.find(c=>c.id===screen.id)!.duration,screen.duration);
  assert.equal(p.clips.filter(c=>c.assetId==="mic").length,1);
});
test("sped-up removed fragments restore exact source coverage after trims",()=>{
  let p=fixture();
  const mic=p.clips.find(c=>c.assetId==="mic")!;
  p=edit(p,{type:"speed",id:mic.id,speed:2,wholeTake:false});
  p=edit(p,{type:"cutRange",start:ticks(1),end:ticks(2),ripple:true});
  const record=p.removedMedia![0];
  const saved=record.clips.find(c=>c.assetId==="mic")!;
  assert.equal(saved.in,ticks(2));assert.equal(saved.speed,2);assert.equal(saved.duration,ticks(1));
  p=edit(p,{type:"restoreMedia",id:record.id});
  const cs=p.clips.filter(c=>c.assetId==="mic").sort((a,b)=>a.in-b.in);
  assert.equal(cs.reduce((n,c)=>n+Math.round(c.duration*(c.speed??1)),0),ticks(10));
});
test("newer changes that pull join edges apart reject restoration without losing either side",()=>{
  let p=edit(fixture(),{type:"cutRange",start:ticks(2),end:ticks(4),ripple:true});
  const right=p.clips.find(c=>c.assetId==="mic"&&c.start===ticks(2))!;
  p=edit(p,{type:"patch",id:right.id,value:{start:ticks(3)}});
  assert.equal(p.removedMedia![0].joinConflict,true);
  assert.throws(()=>edit(p,{type:"restoreMedia",id:p.removedMedia![0].id}),/moved apart/);
});
test("a timing repair moves generated captions but preserves manual captions",()=>{
  let p=fixture();
  const manual=p.captions![1];
  p=edit(p,{type:"caption",id:manual.id,value:{text:"Manual"}});
  p=edit(p,{type:"transcript",assetId:"mic",words:p.transcript.map(w=>({...w,start:w.start+ticks(1),end:w.end+ticks(1)}))});
  assert.equal(p.captions!.find(c=>c.wordIds?.includes("one"))!.start,ticks(3));
  assert.equal(p.captions!.find(c=>c.id===manual.id)!.start,ticks(5));
  p=edit(p,{type:"captions",preserveManual:true});
  assert.equal(p.captions!.find(c=>c.id===manual.id)!.text,"Manual");
});

test("saved cuts and display spacing share revision-safe undo, redo and restore after reopen",async()=>{
  const {ProjectStore}=await import("../packages/project-core/store");
  const {mkdtemp,rm}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const root=await mkdtemp(tmpdir()+"/nami-transcript-history-");
  try{
    const s=new ProjectStore();await s.setWorkspace(root);await s.create("Transcript history");
    await s.commit({type:"import",assets:[{id:"mic",name:"mic",path:"mic.wav",kind:"audio",hasAudio:true,duration:ticks(10)}]},s.project!.revision);
    const key="word:occurrence:one";
    await s.commit({type:"transcriptSpacing",key,whitespace:"  \n\n "},s.project!.revision);
    await s.history("undo",s.project!.revision);assert.equal(s.project!.transcriptSpacing?.[key],undefined);
    await s.history("redo",s.project!.revision);assert.equal(s.project!.transcriptSpacing![key],"  \n\n ");
    await s.commit({type:"cutRange",start:ticks(2),end:ticks(4),ripple:true},s.project!.revision);
    const cut=s.project!.removedMedia![0].id;
    await s.history("undo",s.project!.revision);assert.equal(s.project!.removedMedia?.length||0,0);
    await s.history("redo",s.project!.revision);assert.equal(s.project!.removedMedia![0].id,cut);
    const reopened=new ProjectStore();await reopened.setWorkspace(root);await reopened.open(s.project!.id);
    assert.equal(reopened.project!.transcriptSpacing![key],"  \n\n ");
    await reopened.commit({type:"rename",name:"Kept newer name"},reopened.project!.revision);
    // An out-of-date restore still lands: the newer rename touched nothing it touches (receipts survive reopen).
    await reopened.commit({type:"restoreMedia",id:cut},reopened.project!.revision-1);
    assert.equal(reopened.project!.name,"Kept newer name");
    assert.equal(reopened.project!.clips.reduce((n,c)=>n+c.duration,0),ticks(10));
    await reopened.history("undo",reopened.project!.revision);assert.equal(reopened.project!.removedMedia![0].id,cut);
    await reopened.history("redo",reopened.project!.revision);assert.equal(reopened.project!.removedMedia!.length,0);
  }finally{await rm(root,{recursive:true,force:true});}
});

test("a silence cut drops only the uncertain trailing timestamp, never the source word or a normal split", () => {
  const source = fixture();
  const mic = source.assets.find(a => a.id === "mic")!;
  mic.speech = { version: 1, method: "silero-vad", duration: mic.duration,
    activity: [{ start: 0, end: ticks(2.4) }, { start: ticks(3), end: mic.duration }],
    quiet: [{ start: ticks(2.4), end: ticks(3) }] };
  source.transcript[0].timingUncertain = true;
  const gap = edit(source, { type: "cutRange", start: ticks(2.5), end: ticks(2.8), ripple: true });
  assert.deepEqual(timelineWords(gap, "mic").map(w => w.text), ["One", "Two"]);
  const head = edit(source, { type: "cutRange", start: 0, end: ticks(2.8), ripple: true });
  assert.deepEqual(timelineWords(head, "mic").map(w => w.text), ["Two"]);
  assert.deepEqual(head.transcript, source.transcript);
  const processed = structuredClone(head);
  processed.assets.push({ ...mic, id: "clean", processed: { sourceId: "mic", stem: "voice",
    action: "denoise", run: "r", humHz: 0, fingerprint: "mic" } });
  for (const clip of [...processed.clips, ...processed.removedMedia!.flatMap(g => g.clips)])
    if (clip.assetId === "mic") clip.assetId = "clean";
  assert.deepEqual(timelineWords(processed, "mic").map(w => w.text), ["Two"]);
  const restored = edit(head, { type: "restoreMedia", id: head.removedMedia![0].id });
  assert.ok(timelineWords(restored, "mic").some(w => w.text === "One"));
  const split = edit(source, { type: "split", id: source.clips.find(c => c.assetId === "mic")!.id, at: ticks(2.8) });
  assert.equal(timelineWords(split, "mic").filter(w => w.text === "One").length, 2);
});
