import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { connectRoot, libraryRoots, listLibrary, readLibraryFile, updateRoot } from "../packages/motion/catalogue";
import { readLibraries } from "../packages/motion/library";
async function fixture(t: any) {
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"namicut-catalogue-")); t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const workspace=path.join(root,"workspace");await fs.mkdir(path.join(workspace,".nami-editor"),{recursive:true});await fs.writeFile(path.join(workspace,".nami-editor/workspace.json"),JSON.stringify({libraryFolders:[],untouched:42}));
 const folder=path.join(root,"source");await fs.mkdir(folder);
 return {root,workspace,folder};
}
async function write(root:string,name:string,data:unknown) {const file=path.join(root,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,typeof data==="string"?data:JSON.stringify(data));}
test("connected folders survive reload, dedupe symlinks, hide, relink and disconnect without source writes",async t=>{
 const {root,workspace,folder}=await fixture(t);
 await write(folder,"SKILL.md","# My custom method\nUse my external tools.");
 const before=await fs.readFile(path.join(folder,"SKILL.md"));
 const first=await connectRoot(workspace,folder);
 const alias=path.join(root,"alias");await fs.symlink(folder,alias);
 assert.equal((await connectRoot(workspace,alias)).id,first.id);assert.equal((await libraryRoots(workspace)).length,1);
 assert.equal((await listLibrary(workspace)).items[0].kind,"instruction");
 await updateRoot(workspace,first.id,"hide");assert.equal((await listLibrary(workspace)).items.length,0);
 await updateRoot(workspace,first.id,"show");const oldId=(await listLibrary(workspace)).items[0].id;
 const moved=path.join(root,"moved");await fs.rename(folder,moved);
 const missing=await listLibrary(workspace);assert.equal(missing.roots.length,1);assert.equal(missing.roots[0].available,false);assert.equal(missing.items.length,0);
 assert.match((await readLibraries(workspace))[0].issue!,/unavailable/);
 await connectRoot(workspace,moved,first.id);assert.equal((await listLibrary(workspace)).items[0].id,oldId);
 await updateRoot(workspace,first.id,"disconnect");assert.equal((await libraryRoots(workspace)).length,0);
 assert.deepEqual(await fs.readFile(path.join(moved,"SKILL.md")),before);
 assert.equal(JSON.parse(await fs.readFile(path.join(workspace,".nami-editor/workspace.json"),"utf8")).untouched,42);
});
test("indexed collections search and combine style, kind and aspect filters across multiple pages",async t=>{
 const {workspace,folder}=await fixture(t);const items:any[]=[];
 for(let style=0;style<3;style++) {
  const members=[];
  for(let i=0;i<120;i++) {const id=`graphic-${style}-${i}`;members.push(id);const manifest=`graphics/${id}/graphic.json`;items.push({id,kind:"graphic",version:"1.0.0",manifest});await write(folder,manifest,{schema:"namicut.graphic/1",id,version:"1.0.0",name:`Graphic ${style} ${i}`,description:"Reusable design",tags:[style===1?"warm":"cool"],width:i%2?1080:1920,height:i%2?1920:1080});}
  const id=`style-${style}`,manifest=`styles/${id}/style.json`;items.push({id,kind:"style",version:"1.0.0",manifest});await write(folder,manifest,{schema:"namicut.style/1",id,version:"1.0.0",name:`Style ${style}`,graphics:members});
 }
 await write(folder,"collection.json",{schema:"namicut.collection/1",id:"test",name:"Many styles",items});await connectRoot(workspace,folder);
 const all=await listLibrary(workspace);assert.equal(all.total,363);assert.equal(all.items.length,50);assert.equal(all.nextCursor,50);assert.equal(all.styles.length,3);
 assert.equal((await listLibrary(workspace,{cursor:350})).items.length,13);
 const matches=await listLibrary(workspace,{query:"warm",kind:"graphic",styleId:all.styles[1].id,aspect:"portrait"});assert.equal(matches.total,60);
 assert.equal((await listLibrary(workspace,{query:"Graphic 1 119"})).total,1);
 assert.equal((await listLibrary(workspace,{query:"Reusable design"})).total,360);
 assert.equal((await listLibrary(workspace,{query:"does-not-exist"})).total,0);
 assert.equal((await listLibrary(workspace)).total,363);
});
test("file browsing is confined, bounded and never executes scripts",async t=>{
 const {root,workspace,folder}=await fixture(t);const secret=path.join(root,"outside.txt");await fs.writeFile(secret,"outside");
 await write(folder,"SKILL.md","# Untyped instructions");await write(folder,"danger.js","throw new Error('must never execute')");await write(folder,"large.md","x".repeat(1_000_001));await write(folder,"odd.bin",new Uint8Array([1,2]));await fs.symlink(secret,path.join(folder,"escape.txt"));
 const r=await connectRoot(workspace,folder);
 assert.equal((await readLibraryFile(workspace,r.id,"danger.js")).text,"throw new Error('must never execute')");
 assert.match((await readLibraryFile(workspace,r.id,"large.md")).issue!,/1 MB/);
 assert.match((await readLibraryFile(workspace,r.id,"odd.bin")).issue!,/no built-in preview/);
 assert.ok((await readLibraryFile(workspace,r.id)).files?.find(f=>f.name==="escape.txt")?.issue);
 await assert.rejects(readLibraryFile(workspace,r.id,"../outside.txt"));await assert.rejects(readLibraryFile(workspace,r.id,"escape.txt"));await assert.rejects(readLibraryFile(workspace,"invented-root","SKILL.md"));
 const moved=path.join(root,"moved");await fs.rename(folder,moved);await fs.symlink(root,folder);
 assert.equal((await listLibrary(workspace)).roots[0].available,false);await assert.rejects(readLibraryFile(workspace,r.id,"outside.txt"));
});
test("known plain-folder conventions retain skill-only and unrecognized files",async t=>{
 const {workspace,folder}=await fixture(t);
 await write(folder,".claude/skills/custom/SKILL.md","# Arbitrary method\nNo metadata required.");await write(folder,"vibe/STYLE.md","# Vibe");await write(folder,"vibe/graphics/compositions/custom.html","<html>source only</html>");await write(folder,"vibe/material.bin","material");
 const r=await connectRoot(workspace,folder);const listing=await listLibrary(workspace);
 assert.equal(listing.items.filter(i=>i.kind==="instruction").length,1);assert.equal(listing.items.filter(i=>i.kind==="style").length,1);
 const graphic=listing.items.find(i=>i.kind==="graphic")!;assert.equal(graphic.native,false);assert.equal(graphic.styles.length,1);
 assert.match((await readLibraryFile(workspace,r.id,".claude/skills/custom/SKILL.md")).text!,/Arbitrary method/);
 assert.ok((await readLibraryFile(workspace,r.id,"vibe")).files?.some(f=>f.name==="material.bin"));
});
test("invalid and unsupported indexed entries remain inspectable and cannot escape a root",async t=>{
 const {workspace,folder}=await fixture(t);
 await write(folder,"unknown.json",{schema:"other.graphic/1",id:"foreign",version:"1.0.0",name:"Foreign graphic"});
 await write(folder,"collection.json",{schema:"namicut.collection/1",id:"test",items:[{id:"foreign",kind:"graphic",version:"1.0.0",manifest:"unknown.json"},{id:"escape",kind:"instruction",version:"1.0.0",manifest:"../outside.json"},{id:"foreign",kind:"graphic",version:"1.0.0",manifest:"unknown.json"}]});
 await connectRoot(workspace,folder);const l=await listLibrary(workspace);assert.equal(l.items.length,1);assert.equal(l.items[0].native,false);assert.equal(l.collections[0].issues.length,2);
});
test("declared guides and shared materials retain all style relationships, including duplicate collection IDs",async t=>{
 const {workspace,folder}=await fixture(t);
 for (const directory of ["first","second"]) {
  const base=path.join(folder,directory),items=[];
  for (const id of ["warm","cool"]) {
   items.push({id,kind:"style",version:"1.0.0",manifest:`${id}.json`});
   await write(base,`${id}.json`,{schema:"namicut.style/1",id,version:"1.0.0",guide:"STYLE.md",materials:[{path:"palette.txt",role:"Palette"}],graphics:["graphic"]});
  }
  items.push({id:"graphic",kind:"graphic",version:"1.0.0",manifest:"graphic.json"});
  await write(base,"graphic.json",{schema:"namicut.graphic/1",engine:"hyperframes/1",id:"graphic",version:"1.0.0",name:"Graphic"});
  await write(base,"STYLE.md","# Rules");await write(base,"palette.txt","#112233");
  await write(base,"collection.json",{schema:"namicut.collection/1",id:"same",items});
 }
 const root=await connectRoot(workspace,folder);const l=await listLibrary(workspace);
 assert.equal(l.collections.length,2);assert.equal(new Set(l.collections.map(c=>c.id)).size,2);
 for (const c of l.collections) {
  const styles=l.items.filter(i=>i.collectionId===c.id && i.kind==="style");
  const material=l.items.find(i=>i.collectionId===c.id && i.kind==="material")!;
  assert.deepEqual(new Set(material.styles),new Set(styles.map(i=>i.id)));
  assert.equal((await readLibraryFile(workspace,root.id,styles[0].contentPath)).text,"# Rules");
  for (const style of styles) {
   const filtered=await listLibrary(workspace,{styleId:style.id});
   assert.equal(filtered.total,3);assert.ok(filtered.items.some(i=>i.kind==="graphic" && i.native));
  }
 }
});
