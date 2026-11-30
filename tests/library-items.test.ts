import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { ProjectStore } from "../packages/project-core/store";
import { apply, validate } from "../packages/project-core";
import { connectRoot, listLibrary } from "../packages/motion/catalogue";
import { loadLibraryGraphic, pinLibraryStyle, readLibraryStyle, readPinnedStyle } from "../packages/motion/library-items";
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
async function fixture(t:any) {
 const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"namicut-library-use-")));t.after(()=>fs.rm(base,{recursive:true,force:true}));
 const source=path.join(base,"library"),workspace=path.join(base,"workspace");await fs.mkdir(source);await fs.mkdir(workspace);
 const store=new ProjectStore();await store.setWorkspace(workspace);await store.create("A");
 const write=async(file:string,data:any)=>fs.writeFile(path.join(source,file),typeof data==="string"?data:JSON.stringify(data));
 await write("STYLE.md","# Vibe\nUse warm colour, clear type, restrained motion.");await write("palette.txt","#ee7755");
 await write("style.json",{schema:"namicut.style/1",id:"vibe",version:"1.0.0",name:"Vibe",guide:"STYLE.md",materials:[{path:"palette.txt",role:"reference"}],graphics:["graphic"]});
 const variables=[{id:"title",type:"string",default:"Hello"},{id:"amount",type:"number",default:42},{id:"accent",type:"color",default:"#ee7755"}];
 const html=`<html data-composition-variables='${JSON.stringify(variables)}'><head><style>body{margin:0}</style></head><body><main data-composition-id="main" data-duration="2" data-width="640" data-height="360"><h1 data-var-text="title"></h1></main><script>window.__timelines={main:{seek(){}}};</script></body></html>`;
 await write("index.html",html);
 await write("graphic.json",{schema:"namicut.graphic/1",id:"graphic",version:"1.0.0",name:"Graphic",engine:"hyperframes/1",entry:"index.html",width:640,height:360,duration:2000000,parameters:{title:"Hello",amount:42,accent:"#ee7755"},variables,files:[{path:"index.html",bytes:Buffer.byteLength(html),hash:hash(html)}]});
 await write("collection.json",{schema:"namicut.collection/1",id:"test",items:[{id:"vibe",kind:"style",version:"1.0.0",manifest:"style.json"},{id:"graphic",kind:"graphic",version:"1.0.0",manifest:"graphic.json"}]});
 await connectRoot(workspace,source);const listing=await listLibrary(workspace);
 return {base,source,workspace,store,write,style:listing.items.find(i=>i.kind==="style")!,graphic:listing.items.find(i=>i.kind==="graphic")!};
}
test("selecting a style pins exact files, leaves clips unchanged, survives source removal and is undoable",async t=>{
 const f=await fixture(t),a=f.store.project!.id,dir=f.store.directory;
 const {motion}=await loadLibraryGraphic(f.workspace,f.graphic.id,dir);
 await f.store.commit({type:"motion",motion,start:0},f.store.project!.revision);
 const clips=structuredClone(f.store.project!.clips),motions=structuredClone(f.store.project!.motions);
 const pin=await pinLibraryStyle(f.workspace,f.style.id,dir);
 await f.store.commit({type:"guidanceSelect",style:pin},f.store.project!.revision);
 assert.deepEqual(f.store.project!.clips,clips);assert.deepEqual(f.store.project!.motions,motions);
 const revision=f.store.project!.revision;
 assert.throws(()=>apply(f.store.project!,{type:"guidanceSelect",style:null},revision-1),/revision/);
 await f.write("STYLE.md","# Changed elsewhere");
 assert.match((await readPinnedStyle(dir,pin)).text,/warm colour/);
 const newer=await pinLibraryStyle(f.workspace,f.style.id,dir);assert.notEqual(newer.ref.digest,pin.ref.digest);
 await f.store.commit({type:"guidanceSelect",style:newer},f.store.project!.revision);
 assert.deepEqual(f.store.project!.motions,motions);
 await f.store.history("undo",f.store.project!.revision);
 assert.equal(f.store.project!.library!.style!.ref.digest,pin.ref.digest);
 await fs.rm(f.source,{recursive:true});
 await f.store.open(a);assert.match((await readPinnedStyle(dir,f.store.project!.library!.style!)).text,/warm colour/);
 await f.store.create("B");assert.equal(f.store.project!.library,undefined);
});
test("style pins reject path escapes and missing materials and recover without publishing partial pins",async t=>{
 const f=await fixture(t);await fs.rename(path.join(f.source,"palette.txt"),path.join(f.source,"palette-away.txt"));
 await assert.rejects(pinLibraryStyle(f.workspace,f.style.id,f.store.directory),/Missing style reference/);
 await fs.rename(path.join(f.source,"palette-away.txt"),path.join(f.source,"palette.txt"));
 const pin=await pinLibraryStyle(f.workspace,f.style.id,f.store.directory);
 const invalid=structuredClone(f.store.project!);invalid.library={style:{...pin,guide:"../outside"}};assert.throws(()=>validate(invalid),/style pin/);
 await f.write("style.json",{schema:"namicut.style/1",id:"vibe",version:"1.0.0",name:"Vibe",guide:"../outside.md"});
 await assert.rejects(readLibraryStyle(f.workspace,f.style.id),/inside/);
 await fs.writeFile(path.join(f.store.directory,pin.path,pin.guide),"tampered");
 await assert.rejects(readPinnedStyle(f.store.directory,pin),/changed/);
});
test("library graphics load independent pinned instances and report changed or missing dependencies",async t=>{
 const f=await fixture(t),a=await loadLibraryGraphic(f.workspace,f.graphic.id,f.store.directory),b=await loadLibraryGraphic(f.workspace,f.graphic.id,f.store.directory);
 assert.notEqual(a.motion.id,b.motion.id);assert.notEqual(a.motion.package!.id,b.motion.package!.id);assert.equal(a.item.width,640);assert.equal(a.item.height,360);
 let project=apply(f.store.project!,{type:"motion",motion:a.motion,start:0},0);project=apply(project,{type:"motion",motion:b.motion,start:2000000},1);
 project=apply(project,{type:"motionUpdate",id:a.motion.id,parameters:{title:"Only A"}},2);
 assert.equal(project.motions[1].parameters.title,"Hello");
 const original=await fs.readFile(path.join(f.source,"index.html"));await fs.rm(path.join(f.source,"index.html"));
 await assert.rejects(loadLibraryGraphic(f.workspace,f.graphic.id,f.store.directory),/Missing.*dependency/);
 await fs.writeFile(path.join(f.source,"index.html"),original);assert.equal((await loadLibraryGraphic(f.workspace,f.graphic.id,f.store.directory)).digest,a.digest);
 await fs.appendFile(path.join(f.source,"index.html"),"changed");await assert.rejects(loadLibraryGraphic(f.workspace,f.graphic.id,f.store.directory),/dependency changed/);
});

test("library insertion rejects misleading canvas metadata and recovers after correction",async t=>{
 const f=await fixture(t),file=path.join(f.source,"graphic.json"),manifest=JSON.parse(await fs.readFile(file,"utf8"));
 await f.write("graphic.json",{...manifest,width:360,height:640});
 await assert.rejects(loadLibraryGraphic(f.workspace,f.graphic.id,f.store.directory),/dimensions differ/);
 assert.equal(f.store.project!.revision,0);assert.equal(f.store.project!.clips.length,0);
 await f.write("graphic.json",manifest);assert.equal((await loadLibraryGraphic(f.workspace,f.graphic.id,f.store.directory)).item.aspect,"landscape");
});
