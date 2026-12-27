import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { loadSourcePackage, packageAsset, validateVariables, pinVariableAssets } from "../packages/motion/source-package";
import { approvedFile } from "../packages/project-core/asset-roots";
import { alphaDecoder } from "../packages/motion/alpha-input";
import { apply, createProject, ticks } from "../packages/project-core/index";
import { template, frameDocument } from "../packages/motion/index";
import { audioClipFilter } from "../packages/motion/audio-mix";
import { playbackAudioRuns as audioRuns } from "../packages/project-core/playback-model";
import { envelopeGain, resolvedGain } from "../packages/project-core/audio-envelope";
import { linkedReference, resolveAssetFile, snapshotLinkedAssets } from "../packages/project-core/linked-media";
import { resolveMotion } from "../packages/project-core/motion-bindings";
import { compositionAudio } from "../packages/project-core/composition-media";
import { evaluateEffects } from "../packages/project-core/effects";
const punchScale = (c: Parameters<typeof evaluateEffects>[0], t: number) => evaluateEffects(c, t).zoom.scale;
import vm from "node:vm";
import {parseHTML} from "linkedom";

test("declarative media variables bind scoped pinned URLs and reject arbitrary protocols",()=>{
  const m=template("clear-title");
  m.package={id:"pkg",entry:"index.html",originalEntry:"/index.html",originalRoot:"/",variables:[],scripts:{},files:[{path:"talk.mp4",hash:"hash",bytes:1}]};
  const url="nami-motion://asset/pkg/talk.mp4";
  const {document,window}=parseHTML('<html><body><div data-composition-id="a"><video data-var-src="video" src="fallback.mp4"></video></div><div data-composition-id="b"><video data-var-src="video" src="fallback.mp4"></video></div></body></html>');
  const bootstrap=frameDocument(m).match(/<script>([\s\S]*?)<\/script>/)![1];
  vm.runInNewContext(bootstrap,{window,document});
  (window as any).__hfVariablesByComp={a:{video:url},b:{video:"https://example.com/outside.mp4"}};
  document.dispatchEvent(new window.Event("DOMContentLoaded"));
  assert.deepEqual([...document.querySelectorAll("video")].map(v=>v.getAttribute("src")),[url,"fallback.mp4"]);
});

test("file-backed templates pin approved dependencies, compile nested scopes and retain editable variables", async()=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"namicut-style-")));
  try {
    const src=path.join(root,"source"), dest=path.join(root,"project");
    await fs.mkdir(path.join(src,"compositions"),{recursive:true});
    await fs.mkdir(path.join(src,"assets"));await fs.mkdir(dest);
    await fs.writeFile(path.join(src,"assets","mark.svg"),'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>');
    await fs.writeFile(path.join(src,"compositions","card.html"),`<!doctype html><html data-composition-variables='[{"id":"label","type":"string","default":"Default"},{"id":"dark","type":"boolean","default":false},{"id":"image","type":"string","default":"assets/mark.svg"}]'><body><template><div id="root" data-composition-id="card" data-width="100" data-height="100"><img src="assets/mark.svg"><b></b></div><script>(()=>{const v=window.__hyperframes.getVariables();document.querySelector('b').textContent=v.label;window.__timelines.card={seek(){}}})()</script></template></body></html>`);
    const roots=[{id:"source",name:"Source",path:src}];
    const m=await loadSourcePackage({entry:path.join(src,"compositions","card.html"),projectRoot:src,destination:dest,roots,variables:{label:"Different",dark:true}});
    assert.equal(m.parameters.label,"Different");assert.equal(m.parameters.dark,true);
    assert.ok(m.source.includes("__hfVariablesByComp"));
    assert.ok(m.source.includes(`nami-motion://asset/${m.package!.id}/assets/mark.svg`));
    assert.ok(frameDocument(m).includes("const runtimeMode=true"));
    const sibling=await loadSourcePackage({entry:path.join(src,"compositions","card.html"),projectRoot:src,destination:dest,roots,variables:{label:"Sibling"}});
    assert.equal(sibling.package!.sourceId,m.package!.sourceId);
    assert.notEqual(sibling.package!.id,m.package!.id);
    let p=createProject();p=apply(p,{type:"motion",motion:m,start:0},p.revision);p=apply(p,{type:"motion",motion:sibling,start:ticks(5)},p.revision);
    const refreshed={...m.package!,id:"new-snapshot"};
    p=apply(p,{type:"motionSourceUpdate",id:m.id,source:m.source+"<!--updated-->",package:refreshed},p.revision);
    assert.ok(p.motions.every(x=>x.source.endsWith("<!--updated-->")));
    assert.deepEqual(p.motions.map(x=>x.parameters.label),["Different","Sibling"]);
    await fs.writeFile(path.join(src,"assets","next.svg"),'<svg xmlns="http://www.w3.org/2000/svg"/>');
    const selected=await pinVariableAssets(m,{...m.parameters,image:"assets/next.svg"},dest,roots);
    assert.equal(selected.source,m.source);assert.equal(m.package!.files.some(f=>f.path==="assets/next.svg"),false);
    assert.ok(selected.package!.files.some(f=>f.path==="assets/next.svg"));
    const asset=await packageAsset(dest,[m.package!],m.package!.id,"assets/mark.svg");
    await fs.writeFile(path.join(src,"assets","mark.svg"),"changed source");
    assert.ok((await fs.readFile(asset,"utf8")).startsWith("<svg"));
    await assert.rejects(packageAsset(dest,[m.package!],m.package!.id,"../../secret"),/manifest/);
    await assert.rejects(loadSourcePackage({entry:path.join(src,"compositions","card.html"),projectRoot:src,destination:dest,roots,variables:{unknown:"x"}}),/Unknown component variable/);
  } finally {await fs.rm(root,{recursive:true,force:true});}
});

test("asset grants resolve actual symlink targets and never grant new roots to agents",async()=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"namicut-roots-")));
  try {
    const allowed=path.join(root,"allowed"),outside=path.join(root,"outside");
    await fs.mkdir(allowed);await fs.mkdir(outside);await fs.writeFile(path.join(outside,"media.wav"),"test");
    await fs.symlink(outside,path.join(allowed,"linked"));
    const grants=[{id:"a",name:"Allowed",path:allowed}];
    await assert.rejects(approvedFile(grants,path.join(allowed,"linked/media.wav")),/Folder access required/);
    grants.push({id:"b",name:"External",path:outside});
    assert.equal(await approvedFile(grants,path.join(allowed,"linked/media.wav")),path.join(outside,"media.wav"));
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test("motion instance edits isolate duplicates while shared source edits and undo retain identity",()=>{
  let p=createProject();const m=template("clear-title");
  p=apply(p,{type:"motion",motion:m,start:0},p.revision);
  p=apply(p,{type:"duplicate",id:p.clips[0].id},p.revision);
  p=apply(p,{type:"motionUpdate",id:m.id,clipId:p.clips[1].id,parameters:{title:"Only second"}},p.revision);
  assert.notEqual(p.clips[0].motionId,p.clips[1].motionId);
  assert.notEqual(p.motions.find(m=>m.id===p.clips[0].motionId)!.parameters.title,"Only second");
  assert.equal(p.motions.find(m=>m.id===p.clips[1].motionId)!.parameters.title,"Only second");
});

test("alpha decoder is selected by VP9 alpha metadata, never by WebM extension",()=>{
  assert.deepEqual(alphaDecoder({codec_name:"vp9",tags:{alpha_mode:"1"}}),["-c:v","libvpx-vp9"]);
  for(const codec of ["vp8","av1","h264"])assert.deepEqual(alphaDecoder({codec_name:codec,tags:{alpha_mode:"1"}}),[]);
  assert.deepEqual(alphaDecoder({codec_name:"vp9"}),[]);
});

test("audio fade envelopes share preview and export timing and prevent decoder merging across fades",()=>{
  let p=createProject();
  p=apply(p,{type:"import",assets:[{id:"voice",name:"voice",path:"media/v.wav",kind:"audio",hasAudio:true,duration:ticks(4)}]},p.revision);
  p=apply(p,{type:"patch",id:p.clips[0].id,value:{fadeIn:ticks(.6),fadeOut:ticks(.4)}},p.revision);
  const run=audioRuns(p)[0];assert.equal(run.fadeIn,.6);assert.equal(run.fadeOut,.4);
  assert.equal(envelopeGain(.3,4,run.fadeIn,run.fadeOut),.5);
  assert.ok(audioClipFilter(p.clips[0],0).includes("afade=t=in:st=0:d=0.6"));
  assert.ok(audioClipFilter(p.clips[0],0).includes("afade=t=out:st=3.6:d=0.4"));
  assert.throws(()=>validateVariables([{id:"mode",type:"enum",options:[{value:"paper"}]}],{mode:"typo"}),/Invalid option/);
});

test("linked media is read-only, detects changes, and exports an immutable verified snapshot",async()=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"namicut-linked-")));
  try {
    const file=path.join(root,"original.wav"),dir=path.join(root,"project");await fs.mkdir(dir);await fs.writeFile(file,"original bytes");
    const roots=[{id:"root",name:"Root",path:root}],linked=await linkedReference(file,roots);
    const p=createProject();p.assets.push({id:"a",name:"Original",path:"linked/a.wav",kind:"audio",duration:1,hasAudio:true,linked});
    assert.equal(await resolveAssetFile(dir,p.assets[0],roots),file);
    const fixed=await snapshotLinkedAssets(p,dir,roots);
    assert.equal(fixed.assets[0].linked,undefined);
    await fs.writeFile(file,"new version with different bytes");
    await assert.rejects(resolveAssetFile(dir,p.assets[0],roots),/Source changed/);
    assert.equal(await fs.readFile(path.join(dir,fixed.assets[0].path),"utf8"),"original bytes");
    await assert.rejects(resolveAssetFile(dir,p.assets[0],[]),/Reconnect/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test("word bindings follow the selected occurrence and never jump to a duplicate after deletion",()=>{
  let p=createProject();
  p=apply(p,{type:"import",assets:[{id:"voice",name:"voice",path:"media/v.wav",kind:"audio",hasAudio:true,duration:ticks(5)}]},p.revision);
  const voice=p.clips[0];voice.instanceId="first";
  p=apply(p,{type:"transcript",assetId:"voice",words:[{id:"word",assetId:"voice",text:"Hello",start:ticks(2),end:ticks(2.5)}]},p.revision);
  const m=template("clear-title");m.parameters={cue:0,words:"[]"};
  p=apply(p,{type:"motion",motion:m,start:0},p.revision);
  const motion=p.clips.find(c=>c.motionId)!;
  p=apply(p,{type:"patch",id:motion.id,value:{bindings:[{variable:"cue",kind:"word",instanceId:"first",wordId:"word"},{variable:"words",kind:"transcript",instanceId:"first"}]}},p.revision);
  assert.equal(resolveMotion(p,p.clips.find(c=>c.id===motion.id)!).motion!.parameters.cue,2);
  p=apply(p,{type:"duplicate",id:voice.id},p.revision);
  p=apply(p,{type:"remove",id:voice.id},p.revision);
  const result=resolveMotion(p,p.clips.find(c=>c.id===motion.id)!);
  assert.match(result.issues[0],/removed/);
  assert.equal(result.motion!.parameters.words,"[]");
});

test("embedded sound applies nested media offset and outer trim/speed once",()=>{
  const p=createProject(),m=template("clear-title");
  m.package={id:"pkg",entry:"index.html",originalEntry:"index.html",originalRoot:"/project",variables:[],files:[],scripts:{}};
  m.media=[{id:"sound",path:"sound.wav",start:ticks(1),in:ticks(3),duration:ticks(4),rate:2,volume:.5,hasAudio:true}];
  p.motions.push(m);p.clips.push({id:"c",name:"c",motionId:m.id,trackId:"motion",start:ticks(10),in:ticks(2),duration:ticks(1),speed:2,volume:.8,muted:false,fit:"contain",rect:{x:0,y:0,width:1,height:1}});
  const audio=compositionAudio(p).clips[0];
  assert.equal(audio.start,ticks(10));assert.equal(audio.in,ticks(5));assert.equal(audio.duration,ticks(1));assert.equal(audio.speed,4);assert.equal(audio.volume,.4);
});

test("punch-in evaluates source time continuously across trims and splits",()=>{
  let p=createProject();p=apply(p,{type:"motion",motion:template("clear-title"),start:0},p.revision);
  const c=p.clips[0];c.punch={at:ticks(1),duration:ticks(.5),scale:1.12,originX:.5,originY:.38};
  assert.equal(punchScale(c,ticks(.5)),1);assert.equal(punchScale(c,ticks(2)),1.12);
  const trimmed={...c,start:ticks(4),in:ticks(1.25)};
  assert.equal(punchScale(c,ticks(1.25)),punchScale(trimmed,ticks(4)));
});

test("embedded fades retain their source envelope through outer trims and speed",()=>{
  const p=createProject(),m=template("clear-title");
  m.package={id:"pkg",entry:"index.html",originalEntry:"index.html",originalRoot:"/project",variables:[],files:[],scripts:{}};
  m.media=[{id:"a",path:"sound.wav",start:ticks(1),in:0,duration:ticks(4),rate:1,volume:1,fadeIn:ticks(2),fadeOut:ticks(1),hasAudio:true}];
  p.motions.push(m);p.clips.push({id:"c",name:"c",motionId:m.id,trackId:"motion",start:0,in:ticks(2),duration:ticks(1.5),speed:2,volume:1,muted:false,fit:"contain",rect:{x:0,y:0,width:1,height:1}});
  const c=compositionAudio(p).clips[0];
  assert.equal(resolvedGain(0,c.gainEnvelopes),.5);
  assert.equal(resolvedGain(.5,c.gainEnvelopes),1);
  assert.equal(resolvedGain(1.25,c.gainEnvelopes),.5);
  assert.match(audioClipFilter(c,0),/aeval/);
});

test("host-clipped media fades retain the original envelope origin",()=>{
  const p=createProject(),m=template("clear-title");
  m.package={id:"pkg",entry:"index.html",originalEntry:"index.html",originalRoot:"/project",variables:[],files:[],scripts:{}};
  m.media=[{id:"a",path:"a.wav",start:ticks(1),in:ticks(2),duration:ticks(3.5),rate:2,volume:1,fadeIn:ticks(1),fadeOut:ticks(1),fadeOffset:ticks(.5),fadeDuration:ticks(4),hasAudio:true}];
  p.motions.push(m);p.clips.push({id:"c",name:"c",motionId:m.id,trackId:"motion",start:0,in:ticks(1.5),duration:ticks(1.5),speed:2,volume:1,muted:false,fit:"contain",rect:{x:0,y:0,width:1,height:1}});
  const c=compositionAudio(p).clips[0];assert.equal(c.in,ticks(3));assert.equal(resolvedGain(0,c.gainEnvelopes),1);assert.equal(resolvedGain(1.25,c.gainEnvelopes),.5);
});

test("built-in motion keeps supplied title text and remaining template defaults", () => {
  const card = template("clear-title", ticks(3), { title: "ACCESS CHECK", subtitle: "" });
  assert.equal(card.parameters.title, "ACCESS CHECK");
  assert.equal(card.parameters.subtitle, "");
  assert.equal(card.parameters.accent, template("clear-title").parameters.accent);
});
