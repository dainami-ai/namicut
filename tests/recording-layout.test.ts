import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { apply, createProject, ticks, type Asset, type Command, type Project } from "../packages/project-core/index";
import { evaluatedCanvas } from "../packages/project-core/layouts";
import { ProjectStore, binary } from "../packages/project-core/store";
import { takeLayoutRange, type RecordingTemplate } from "../packages/project-core/recording-layout";
import { buildChunk, tablePlan } from "../apps/desktop/renderer/engine/layer-table";
import { LAYER } from "../apps/desktop/renderer/engine/contract";
import { exportProject } from "../packages/motion/export";

const edit = (p:Project,c:Command) => apply(p,c,p.revision);
const template:RecordingTemplate = {
  id:"demo", name:"Demo", version:1, kind:"side", split:0.36, cameraFirst:true,
  style:{padding:0.09, cameraSize:1, cameraShape:"circle"}, background:{backdrop:"solid",background:"#000000"},
};
const save:Command = {type:"recordingTemplate", template, useDefault:true};
const assets = (id:string): Asset[] => ["screen","camera"].map(role => ({
  id:id+role, takeId:id, name:role+".mov", path:id+role+".mov", kind:"video", duration:ticks(1), width:320, height:180, hasAudio:false,
}));
const record = (sceneId:string,takeId:string):Extract<Command,{type:"import"}> => ({type:"import",sceneId,takeId,assets:assets(takeId)});

test("recording drafts are validated and defaults only affect subsequent takes", () => {
  const original = createProject("Demo");
  const p = edit(original,save);
  assert.deepEqual(p.canvas,original.canvas);
  assert.deepEqual(p.layoutStyle,original.layoutStyle);
  assert.throws(()=>edit(p,save));
  assert.throws(()=>edit(p,{type:"recordingDefault",id:"missing"}));
  assert.throws(()=>edit(original,{...save,template:{...template,style:{padding:5}}}));
  const one = edit(p,record(p.scenes![0].id,"a"));
  const two = edit(edit(one,{type:"recordingDefault",id:"camera"}),{...record("two","b"),chunkAction:"append"});
  assert.deepEqual(two.layouts![0], one.layouts![0]);
  assert.equal(two.layouts![1].kind,"camera");
  const moved = edit(two,{type:"moveScene",id:"two",index:0});
  assert.equal(moved.layouts!.find(l=>l.recordingLayoutId==="demo")!.start,ticks(1));
  const split = edit(moved,{type:"layoutSplit",id:two.layouts![0].id,at:ticks(1.5)});
  assert.ok(takeLayoutRange(split,split.takes[0])?.manual);
  assert.throws(()=>edit(split,{type:"takeLayout",takeId:"a",id:"screen"}),/edited/);
  const replaced = edit(split,{type:"takeLayout",takeId:"a",id:"screen",replace:true});
  assert.equal(replaced.layouts?.length,2);
  assert.equal(replaced.layouts?.find(l=>l.start===0)?.kind,"camera");
});

test("template backgrounds remain local to the linked take",()=>{
  const backgrounds: RecordingTemplate["background"][] = [
    {wallpaperId:"aqua-blue"},
    {gradient:{type:"linear",angle:90,stops:[{position:0,color:"#abcdef"},{position:1,color:"#ffffff"}]}},
    {backgroundAssetId:"poster"},
  ];
  for(const background of backgrounds) {
    const scene = createProject("Background");
    scene.assets.push({id:"poster",name:"poster.png",path:"poster.png",kind:"image",hasAudio:false,duration:ticks(3),width:320,height:180});
    const draft = edit(scene,{...save,template:{...template,background}});
    const p = edit(draft,record(scene.scenes![0].id,"a"));
    assert.deepEqual(p.canvas,scene.canvas);
    for (const key of Object.keys(background) as (keyof typeof background)[])
      assert.deepEqual(evaluatedCanvas(p,0)[key],background[key]);
    assert.deepEqual(evaluatedCanvas(p,ticks(1)),scene.canvas);
    if (background.backgroundAssetId) assert.throws(()=>edit(p,{type:"forgetAssets",assetIds:["poster"]}),/used|found/);
  }
});

test("take layout and edited sections survive undo, redo, retake and reopen",async()=>{
  const root = await mkdtemp(path.join(tmpdir(),"nami-template-"));
  try {
    const store = new ProjectStore();
    await store.setWorkspace(root);
    await store.create("Template");
    const commit = (c:Command)=>store.commit(c,store.project!.revision);
    const id = store.project!.scenes![0].id;
    await commit(save);
    await commit(record(id,"a"));
    await commit({type:"takeLayout",takeId:"a",id:"bubble"});
    await store.history("undo",store.project!.revision);
    assert.deepEqual(store.project!.layouts![0].recordingStyle,template.style);
    await store.history("redo",store.project!.revision);
    const section = store.project!.layouts![0];
    assert.equal(section.kind,"bubble");
    await commit({type:"layoutUpdate",id:section.id,value:{kind:"camera"}});
    await commit({...record(id,"b"),chunkAction:"replace"});
    const other = new ProjectStore();
    await other.setWorkspace(root);
    await other.open(store.project!.id);
    assert.equal(other.project!.layouts![0].kind,"camera");
    assert.deepEqual(other.project!.recordingTemplates,[template]);
  } finally { await rm(root,{recursive:true,force:true}); }
});

test("material review sets the linked pair's next insertion without restyling earlier inserts",()=>{
  const media = assets("m").map(({takeId,...a})=>a);
  let p = edit(edit(createProject("Material"),save),{type:"import",insert:false,recordedMaterial:true,assets:media});
  const insert:Command = {type:"insert",assetId:"mscreen",with:["mcamera"]};
  p = edit(p,insert);
  p = edit(p,{type:"materialLayout",assetIds:media.map(a=>a.id),id:"camera"});
  p = edit(p,insert);
  assert.deepEqual(p.layouts!.map(l=>l.kind),["side","camera"]);
});

test("new player layer boxes match exported recording and background pixels in both orientations",async()=>{
  const root = await mkdtemp(path.join(tmpdir(),"nami-layout-render-"));
  try {
    let p = edit(createProject("Render"),save);
    p = edit(p,record(p.scenes![0].id,"a"));
    for(const a of p.assets) execFileSync(binary("ffmpeg"),["-v","error","-f","lavfi","-i",
      "color=c="+(a.name==="screen.mov"?"red":"white")+":s=320x180:r=30:d=1","-c:v","libx264",path.join(root,a.path)]);
    for(const [width,height] of [[320,180],[180,320]]){
      p.canvas = {...p.canvas,width,height,background:"#ffffff",backdrop:"solid"};
      const lanes = ["video","camera"];
      const {data} = buildChunk(p,lanes,tablePlan(p,lanes),0,1,1,id=>id);
      const chunks:Buffer[] = [];
      const videoStream = new Writable({write(chunk,_enc,next){chunks.push(Buffer.from(chunk));next();}});
      await exportProject(p,root,()=>{},{output:path.join(root,"unused"),losslessVideoOnly:true,videoStream,range:{start:0,end:30000}});
      videoStream.end();
      const frame = Buffer.concat(chunks);
      assert.ok(frame[0]<32,"black template background");
      for (const [i,y] of [81,235].entries()){
        const offset = i*LAYER.STRIDE+LAYER.box;
        const [x0,y0,w,h] = data.slice(offset,offset+4);
        const luma = frame[Math.floor(y0+h/2)*width+Math.floor(x0+w/2)];
        assert.ok(w>0 && h>0 && Math.abs(luma-y)<10,lanes[i]+" luma "+luma);
      }
    }
  } finally { await rm(root,{recursive:true,force:true}); }
});

test("Use layout pins a custom default without creating a template or changing earlier takes", () => {
  const custom = (id:string,padding:number): Command => ({
    type:"recordingCustom",layout:{...template,id,style:{...template.style,padding}},
  });
  let p = edit(createProject("Custom"),custom("first",0.04));
  assert.equal(p.recordingDefault,"first");
  assert.equal(p.recordingTemplates,undefined);
  p = edit(p,record(p.scenes![0].id,"a"));
  const media=assets("m").map(({takeId,...asset})=>asset);
  p = edit(p,{type:"import",insert:false,recordedMaterial:true,assets:media});
  p = edit(edit(p,custom("unused",0.1)),custom("latest",0.12));
  assert.deepEqual(p.recordingCustom?.map(t=>t.id),["first","latest"]);
  p = edit(p,{...record("second","b"),chunkAction:"append"});
  p = edit(p,{type:"insert",assetId:"mscreen",with:["mcamera"]});
  assert.deepEqual(p.layouts!.map(l=>l.recordingStyle?.padding),[0.04,0.12,0.04]);
  assert.equal(p.recordingTemplates,undefined);
  assert.throws(()=>edit(p,custom("invalid",-1)),/style/);
});
