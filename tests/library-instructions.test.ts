import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { editPage, readPage, editPack, readPack } from "../packages/project-core/project-home";
import { ProjectStore } from "../packages/project-core/store";
import { connectRoot, listLibrary } from "../packages/motion/catalogue";
import { readLibraryInstruction, pinLibraryInstruction, readProjectContext, requirementResults } from "../packages/motion/library-instructions";
import { grantInstructionDestination, planInstructionSave, saveInstruction } from "../packages/motion/instruction-save";
import { TOOLS, PROJECT_METHODS, WRITE_METHODS } from "../packages/mcp/tools";
async function fixture(t:any) {
  const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"namicut-instructions-")));t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const workspace=path.join(base,"workspace"),source=path.join(base,"source"),dest=path.join(base,"saved");
  await Promise.all([workspace,source,dest].map(d=>fs.mkdir(d)));
  const store=new ProjectStore();await store.setWorkspace(workspace);await store.create("A");
  const write=async(file:string,v:any)=>fs.writeFile(path.join(source,file),typeof v==="string"?v:JSON.stringify(v));
  const text='---\nname: custom-method\n---\n\n# Exact instructions\nKeep arbitrary prose, `scripts/kie.js`, Unicode ✓ and original spacing.\n';
  await write('SKILL.md',text);await write('notes.md','Declared reference');await write('private.txt','UNSELECTED PRIVATE SENTINEL');await write('never-run.js','throw new Error("MUST NEVER EXECUTE");');
  const manifest={schema:'namicut.instruction/1',id:'edit',version:'1.0.0',name:'Edit method',entry:'SKILL.md',materials:[{path:'notes.md',role:'reference'},{path:'never-run.js',role:'other'}],requirements:[{id:'font',kind:'font',label:'Missing brand font',path:'absent.woff2',required:true},{id:'notes',kind:'file',label:'Reference',path:'notes.md'},{id:'kie',kind:'external',provider:'kie',label:'KIE for the specific script',required:true},{id:'video',kind:'capability',label:'Generate video'},{id:'hf',kind:'runtime',runtime:'hyperframes/1',label:'Graphics engine'}]};
  await write('instruction.json',manifest);await write('collection.json',{schema:'namicut.collection/1',id:'methods',items:[{id:'edit',kind:'instruction',version:'1.0.0',manifest:'instruction.json'}]});
  await connectRoot(workspace,source);const item=(await listLibrary(workspace,{kind:'instruction'})).items[0];
  return {base,workspace,source,dest,store,write,item,text,manifest};
}
test('instruction context contains only exact selected snapshots; missing and external requirements stay honest',async t=>{
  const f=await fixture(t),preview=await readLibraryInstruction(f.workspace,f.item.id);
  assert.equal(preview.text,f.text);assert.deepEqual(preview.checks.map(r=>r.status),['missing','available','unknown','unknown','available']);
  const pin=await pinLibraryInstruction(f.workspace,f.item.id,f.store.directory,preview.digest);
  const a=f.store.project!.id,root=f.store.directory;
  await f.store.commit({type:'guidanceSelect',instructions:[pin]},0);
  const context=await readProjectContext(f.store.project!,root);
  assert.equal(context.projectId,a);assert.equal(context.instructions[0].text,f.text);
  assert(!JSON.stringify(context).includes('PRIVATE SENTINEL'));assert(!JSON.stringify(context).includes('private.txt'));
  assert(!JSON.stringify(context).includes(f.source));
  await f.write('SKILL.md','Changed source');await fs.rm(f.source,{recursive:true});
  assert.equal((await readProjectContext(f.store.project!,root)).instructions[0].text,f.text);
  await f.store.create('B');assert.deepEqual((await readProjectContext(f.store.project!,f.store.directory)).instructions,[]);
  await f.store.open(a);assert.equal((await readProjectContext(f.store.project!,root)).instructions[0].text,f.text);
});
test('selection updates are revision checked, undoable, isolated from style changes and reject duplicate pins',async t=>{
  const f=await fixture(t),root=f.store.directory,one=await pinLibraryInstruction(f.workspace,f.item.id,root);
  await f.store.commit({type:'guidanceSelect',instructions:[one]},0);
  await f.write('SKILL.md','Version two');const two=await pinLibraryInstruction(f.workspace,f.item.id,root);
  await assert.rejects(f.store.commit({type:'guidanceSelect',instructions:[two]},0),/revision/);
  assert.equal(f.store.project!.library!.instructions![0].ref.digest,one.ref.digest);
  await f.store.commit({type:'guidanceSelect',instructions:[two]},1);
  await f.store.history('undo',2);
  assert.equal(f.store.project!.library!.instructions![0].ref.digest,one.ref.digest);
  await f.store.commit({type:'guidanceSelect',style:null},f.store.project!.revision);
  assert.equal(f.store.project!.library!.instructions!.length,1);
  await assert.rejects(f.store.commit({type:'guidanceSelect',instructions:[one,one]},f.store.project!.revision),/Duplicate/);
});
test('plain metadata-free skills remain exact and selectable; malformed paths and missing materials fail safely',async t=>{
  const f=await fixture(t);await fs.rm(path.join(f.source,'collection.json'));
  const plain=(await listLibrary(f.workspace,{kind:'instruction'})).items[0];
  const r=await readLibraryInstruction(f.workspace,plain.id);assert.equal(r.text,f.text);assert.deepEqual(r.requirements,[]);assert.equal(r.files.length,1);
  await f.write('collection.json',{schema:'namicut.collection/1',id:'methods',items:[{id:'edit',kind:'instruction',version:'1.0.0',manifest:'instruction.json'}]});
  await f.write('instruction.json',{...f.manifest,requirements:[{id:'bad',kind:'file',label:'Escape',path:'../private.txt'}]});
  await assert.rejects(readLibraryInstruction(f.workspace,f.item.id),/Invalid requirement/);
  await f.write('instruction.json',f.manifest);await fs.rm(path.join(f.source,'notes.md'));
  await assert.rejects(pinLibraryInstruction(f.workspace,f.item.id,f.store.directory),/Missing instruction/);
  assert.equal(f.store.project!.revision,0);
});
test('source changes invalidate reviewed instruction selection',async t=>{
  const f=await fixture(t),before=await readLibraryInstruction(f.workspace,f.item.id);
  await f.write('SKILL.md','Changed after preview');
  await assert.rejects(pinLibraryInstruction(f.workspace,f.item.id,f.store.directory,before.digest),/changed since preview/);
  assert.equal(f.store.project!.revision,0);
});
test('instruction saves require a write grant; copies publish readable immutable versions with dependencies',async t=>{
  const f=await fixture(t),readRoot=await connectRoot(f.workspace,f.dest);
  const request={destinationRootId:readRoot.id,collectionId:'personal',itemId:'my-edit',name:'My edit',version:'1.0.0',text:f.text,sourceId:f.item.id,expectedIndexDigest:null};
  await assert.rejects(planInstructionSave(f.workspace,request),/writable/);
  await grantInstructionDestination(f.workspace,f.dest);
  const plan=await planInstructionSave(f.workspace,request);
  await assert.rejects(saveInstruction(plan,'preview','req1'),/save intent/);
  const result=await saveInstruction(plan,'save','req1');assert.deepEqual(await saveInstruction(plan,'save','req1'),result);
  assert.equal(await fs.readFile(path.join(f.dest,result.path,'SKILL.md'),'utf8'),f.text);
  const saved=(await listLibrary(f.workspace,{kind:'instruction'})).items.find(i=>i.itemId==='my-edit')!;
  const read=await readLibraryInstruction(f.workspace,saved.id);assert.equal(read.text,f.text);assert.equal(read.checks[0].status,'missing');assert.equal(read.checks[1].status,'available');
  assert(!read.files.some(x=>x.path.endsWith('private.txt')));
  const plan2=await planInstructionSave(f.workspace,{...request,version:'1.0.1',text:'New version',expectedIndexDigest:result.indexDigest});
  await saveInstruction(plan2,'save','req2');
  assert.equal(await fs.readFile(path.join(f.dest,'skills/my-edit/1.0.0/SKILL.md'),'utf8'),f.text);
  assert.equal(await fs.readFile(path.join(f.source,'SKILL.md'),'utf8'),f.text);
  assert.equal((await listLibrary(f.workspace,{kind:'instruction'})).items.filter(i=>i.itemId==='my-edit').length,1);
});
test('save conflicts, changed source, locks and symlink escapes never publish partial collection updates',async t=>{
  const f=await fixture(t),dest=await grantInstructionDestination(f.workspace,f.dest);
  const req={destinationRootId:dest.id,collectionId:'personal',itemId:'edit',name:'Edit',version:'1.0.0',text:f.text,sourceId:f.item.id,expectedIndexDigest:null};
  const plan=await planInstructionSave(f.workspace,req);
  await fs.writeFile(path.join(f.dest,'.namicut-write-lock'),'other writer');await assert.rejects(saveInstruction(plan,'save','req'),/in progress/);assert.equal(await fs.readFile(path.join(f.dest,'.namicut-write-lock'),'utf8'),'other writer');await fs.rm(path.join(f.dest,'.namicut-write-lock'));
  await f.write('SKILL.md','Changed');await assert.rejects(saveInstruction(plan,'save','req'),/changed since preview/);
  await f.write('SKILL.md',f.text);
  const outside=path.join(f.base,'outside');await fs.mkdir(outside);await fs.symlink(outside,path.join(f.dest,'skills'));
  await assert.rejects(saveInstruction(plan,'save','req'),/outside|escape|allowed/i);assert.deepEqual(await fs.readdir(outside),[]);
  await fs.rm(path.join(f.dest,'skills'));
  const result=await saveInstruction(plan,'save','req');
  await assert.rejects(planInstructionSave(f.workspace,{...req,version:'1.0.1'}),/Collection changed/);
  assert(result.indexDigest);
});
test('context tools require explicit project targets and use the shared writer guard',()=>{
  for(const name of ['editor_project_context','editor_select_guidance'])assert(TOOLS.find(t=>t.name===name)!.inputSchema.required.includes('projectId'));
  assert(PROJECT_METHODS.has('projectContext'));assert(PROJECT_METHODS.has('selectGuidance'));assert(WRITE_METHODS.has('selectGuidance'));
});

test('unsupported local/runtime declarations stay distinct from unverified external tools',()=>{
  const checks=requirementResults([
    {id:'font',kind:'font',label:'System font without a local file'},
    {id:'runtime',kind:'runtime',runtime:'unavailable/1',label:'Other graphics runtime'},
    {id:'custom',kind:'other',label:'A custom workflow prerequisite'},
  ],[]);
  assert.deepEqual(checks.map(r=>r.status),['unsupported','unsupported','unknown']);
});
test('changed pinned metadata or material bytes cannot masquerade as verified project guidance',async t=>{
  const f=await fixture(t),pin=await pinLibraryInstruction(f.workspace,f.item.id,f.store.directory);
  await f.store.commit({type:'guidanceSelect',instructions:[pin]},0);
  const project=structuredClone(f.store.project!);
  project.library!.instructions![0].requirements![0].label='Tampered requirement';
  await assert.rejects(readProjectContext(project,f.store.directory),/metadata changed/);
  const notes=path.join(f.store.directory,pin.path,'notes.md');
  const original=await fs.readFile(notes);await fs.writeFile(notes,Buffer.alloc(original.length,120));
  await assert.rejects(readProjectContext(f.store.project!,f.store.directory),/file changed/);
  await fs.writeFile(notes,original);
  assert.equal((await readProjectContext(f.store.project!,f.store.directory)).instructions[0].text,f.text);
});

test('library guidance coexists with scenes, take swaps, computed layouts, zooms, Page and publishing drafts',async t=>{
  const f=await fixture(t),store=f.store,dir=store.directory;
  const commit=(command:any)=>store.commit(command,store.project!.revision);
  const sceneId=store.project!.scenes![0].id;
  for(const takeId of ['one','two'])await commit({type:'import',sceneId,takeId,assets:[{
    id:takeId+'-screen',takeId,name:'screen.mov',path:takeId+'/screen.mov',kind:'video',duration:6_000_000,width:1280,height:720,hasAudio:false,
  }]});
  await commit({type:'layoutAdd',layout:{start:0,duration:6_000_000,kind:'screen'}});
  await commit({type:'zoomAdd',zoom:{assetId:'one-screen',start:1_000_000,end:4_000_000,level:2,focus:{kind:'point',x:.5,y:.5},animation:'smooth'}});
  const page=await editPage(dir,[{op:'add',block:{type:'text',text:'Keep the scene script'}}],0,{by:'user'});
  const pack=await editPack(dir,[],[{op:'title.set',text:'Keep the publishing title'}],0,{by:'user'},[]);
  const before=structuredClone(store.project!);
  const pin=await pinLibraryInstruction(f.workspace,f.item.id,dir);
  await commit({type:'guidanceSelect',instructions:[pin]});
  for(const field of ['clips','scenes','takes','layouts','zooms'] as const)assert.deepEqual(store.project![field],before[field]);
  await commit({type:'useTake',takeId:'two'});
  assert.equal(store.project!.scenes![0].selectedTakeId,'two');
  assert.equal((await readProjectContext(store.project!,dir)).instructions[0].text,f.text);
  await store.history('undo',store.project!.revision);
  assert.deepEqual(store.project!.clips,before.clips);
  assert.deepEqual(store.project!.zooms,before.zooms);
  assert.deepEqual(store.project!.layouts,before.layouts);
  assert.deepEqual(await readPage(dir),page);
  assert.deepEqual((await readPack(dir,[])).pack,pack);
  const id=store.project!.id;await store.open(id);
  assert.equal((await readProjectContext(store.project!,dir)).instructions[0].text,f.text);
  assert.deepEqual(await readPage(dir),page);
  assert.deepEqual((await readPack(dir,[])).pack,pack);
});
