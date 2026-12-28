import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProjectStore } from "../packages/project-core/store";
import { readBin, changeBin, moveToSystemTrash } from "../packages/project-core/project-trash";
import { discoverLocations } from "../packages/project-core/project-locations";
import { workspaceParent } from "../packages/project-core/workspace-root";

async function setup(t:TestContext) {
  const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"workflow-")));
  const root=path.join(base,"work");
  await fs.mkdir(root);
  const editor = new ProjectStore();
  await editor.setWorkspace(root);
  t.after(() => fs.rm(base, {recursive:true,force:true}));
  return {root, editor};
}

test("a nested workspace never replaces the current project or creates another index", async t=>{
  const {root,editor}=await setup(t);
  const {id}=await editor.create("Interview");
  const child=path.join(root,"NamiCut Projects");
  for(const file of [child,editor.directory,path.join(root,".nami-editor"),path.join(child,"new")])
    assert.equal(await workspaceParent(file),root);
  await assert.rejects(editor.setWorkspace(child),/above/);
  assert.equal(editor.displayedId,id);
  assert.equal(editor.root,root);
  await assert.rejects(fs.access(path.join(child,".nami-editor")));
});

test("failed system Trash leaves the project intact, Bin survives reopen and restores unchanged media",async t=>{
  const {root,editor}=await setup(t);
  const {id}=await editor.create("Sample");
  const dir=editor.directory;
  const media=path.join(dir,"media","input");
  await fs.writeFile(media,"original");
  const manifest=path.join(dir,"project.nami.json"), before=await fs.readFile(manifest,"utf8");
  await assert.rejects(moveToSystemTrash(root,id,dir,async()=>{throw Error("no bin");}),/Trash unavailable/);
  assert.equal(editor.displayedId,id);
  await assert.rejects(fs.access(path.join(root,".nami-editor","trashed.json")));
  const locations=await discoverLocations(root);
  await changeBin(root,id,locations,false);
  editor.forget(id);
  assert.deepEqual((await readBin(root)).map(r=>r.id),[id]);
  assert.deepEqual(await editor.list(),[]);
  await assert.rejects(editor.open(id),/not found/);
  const fresh=new ProjectStore();
  assert.deepEqual(await fresh.setWorkspace(root),[]);
  await assert.rejects(changeBin(root,id,{[id]:"elsewhere"},true));
  assert.equal((await readBin(root)).length,1);
  await changeBin(root,id,locations,true);
  assert.equal((await editor.open(id)).id,id);
  assert.equal(await fs.readFile(media,"utf8"),"original");
  assert.equal(await fs.readFile(manifest,"utf8"),before);
});

test("corrupt Bin never becomes an empty Bin or overwrites its contents",async t=>{
  const {root,editor}=await setup(t);
  const {id}=await editor.create("Sample");
  const index=path.join(root,".nami-editor","bin.json");
  await fs.writeFile(index,"incomplete");
  await assert.rejects(changeBin(root,id,await discoverLocations(root),false));
  assert.equal(await fs.readFile(index,"utf8"),"incomplete");
});

test("listing or creating while offline never recreates a missing workspace", async t=>{
  const {root,editor}=await setup(t);
  await editor.create("Sample");
  await fs.rename(root,root+"-offline");
  await assert.rejects(editor.list());
  await assert.rejects(editor.create("Lost"));
  await assert.rejects(fs.access(root));
  await fs.rename(root+"-offline",root);
  assert.equal((await editor.list()).length,1);
});

test("an interrupted move stays unconfirmed and the restored original reopens",async t=>{
  const {root,editor}=await setup(t);
  const {id}=await editor.create("Example");
  const dir=editor.directory;
  const moved=path.join(root,"holding");
  await assert.rejects(moveToSystemTrash(root,id,dir,async folder=>{
    await fs.rename(folder,moved);
    throw Error("drive lost");
  }),/Move interrupted/);
  await fs.access(path.join(root,".nami-editor","trash-pending-"+id+".json"));
  await assert.rejects(fs.access(path.join(root,".nami-editor","trashed.json")));
  editor.forget(id);
  await assert.rejects(editor.open(id));
  await fs.rename(moved,dir);
  assert.equal((await editor.open(id)).id,id);
});

test("projects copied without a workspace marker cannot become nested workspaces", async t=>{
  const {root,editor}=await setup(t);
  for (const name of ["NamiCut Projects","Nami Editor Projects"]) {
    const video=path.join(root,"copy",name,"Interview");
    await fs.mkdir(video,{recursive:true});
    await fs.writeFile(path.join(video,"project.nami.json"),"{}");
    await fs.mkdir(path.join(video,"media"));
    await assert.rejects(workspaceParent(path.join(video,"new")),/workspace/);
    for (const folder of [video,path.join(video,"media")]) {
      await assert.rejects(editor.setWorkspace(folder),/workspace/);
      assert.equal(editor.root,root);
      await assert.rejects(fs.access(path.join(folder,".nami-editor")));
    }
  }
});

import { binDetails, purgeBinProject } from "../packages/project-core/bin-files";
import { readLocations } from "../packages/project-core/project-locations";
import { folderLabel } from "../packages/project-core/folder-names";

test("plain project folders, collision, rename, undo and reopen retain original media", async t=>{
  const {root,editor}=await setup(t);
  editor.enableHistory(()=>assert.fail("history"));
  const first=await editor.create("My video");
  const firstDir=editor.directory;
  assert.equal(path.basename(firstDir),"My video");
  const second=await editor.create("My video");
  assert.equal(path.basename(editor.directory),"My video (2)");
  await fs.writeFile(path.join(editor.directory,"media","take"),"source");
  await editor.commit({type:"rename",name:"Demo 作品"},second.revision);
  assert.equal(path.basename(editor.directory),"Demo 作品");
  await editor.history("undo",editor.project!.revision);
  assert.equal(path.basename(editor.directory),"My video (2)");
  await editor.history("redo",editor.project!.revision);
  assert.equal(await editor.directoryFor(first.id),firstDir);
  const reopened=new ProjectStore();
  await reopened.setWorkspace(root);
  assert.equal((await reopened.open(second.id)).name,"Demo 作品");
  assert.equal(await fs.readFile(path.join(reopened.directory,"media","take"),"utf8"),"source");
  assert.equal(folderLabel("CON"),"_CON");
  assert.equal(folderLabel("../demo:movie?"),"..-demo-movie-");
  assert.equal(folderLabel(".."),"Untitled video");
});

test("Finder rename reconnects after restart, then a second rename updates an open session",async t=>{
  const {root,editor}=await setup(t);
  const {id}=await editor.create("Video");
  const dir=path.join(root,"NamiCut Projects","Reconnected");
  await fs.rename(editor.directory,dir);
  const reopened=new ProjectStore();
  assert.equal((await reopened.setWorkspace(root))[0].name,"Reconnected");
  assert.equal((await reopened.open(id)).name,"Reconnected");
  await fs.rename(dir,dir+" again");
  await reopened.list();
  assert.equal(reopened.directory,dir+" again");
  assert.equal(reopened.project?.name,"Reconnected again");
  assert.equal((await readLocations(root))[id],"NamiCut Projects/Reconnected again");
  assert.equal((await reopened.list())[0].revision,2);
});

test("a copied ID cannot hide other projects or replace a registered folder",async t=>{
  const {editor}=await setup(t);
  const a=await editor.create("First");
  const old=editor.directory;
  const b=await editor.create("Other");
  await fs.cp(old,old+" copy",{recursive:true});
  const rows=await editor.list();
  assert.match(rows.find(r=>r.id===a.id)?.unavailable??"",/Duplicate/);
  await assert.rejects(editor.open(a.id),/Duplicate/);
  assert.equal((await editor.open(b.id)).name,"Other");
  await editor.commit({type:"rename",name:"Renamed"},b.revision);
  assert.equal(path.basename(editor.directory),"Renamed");
});

test("Bin inventories files, protects changed contents and only purges the confirmed entry",async t=>{
  const {root,editor}=await setup(t);
  const keep=await editor.create("Keep");
  const {id}=await editor.create("Remove");
  const dir=editor.directory;
  await fs.mkdir(path.join(dir,"recordings"));
  await fs.writeFile(path.join(dir,"recordings","original"),"hello");
  await fs.writeFile(path.join(dir,"exports","video"),"out");
  await assert.rejects(purgeBinProject(root,id,"invalid"));
  await changeBin(root,id,await discoverLocations(root),false);
  editor.forget(id);
  const item=await binDetails(root,id);
  assert.equal(item.sizes.recordings,5);
  assert.equal(item.sizes.exports,3);
  const extra=path.join(dir,"media","extra");
  await fs.writeFile(extra,"late");
  await assert.rejects(purgeBinProject(root,id,item.stamp!),/changed/);
  assert.equal(await fs.readFile(path.join(dir,"recordings","original"),"utf8"),"hello");
  const nested=path.join(dir,"media","project.nami.json");
  await fs.writeFile(nested,"{}");
  await assert.rejects(binDetails(root,id),/another project/);
  await fs.unlink(nested);
  if(process.platform!=="win32"){
    const link=path.join(dir,"media","link");
    await fs.symlink(await editor.directoryFor(keep.id),link);
    await assert.rejects(binDetails(root,id),/linked/);
    await fs.unlink(link);
  }
  await purgeBinProject(root,id,(await binDetails(root,id)).stamp!);
  assert.deepEqual(await readBin(root),[]);
  await assert.rejects(fs.access(dir));
  assert.deepEqual((await editor.list()).map(row=>row.id),[keep.id]);
});

test("a renamed hidden folder stays hidden and requires restore before it reconnects",async t=>{
  const {root,editor}=await setup(t);
  const {id}=await editor.create("Hidden");
  const before=editor.directory;
  await changeBin(root,id,await discoverLocations(root),false);
  editor.forget(id);
  await fs.rename(before,before+" renamed");
  assert.deepEqual(await editor.list(),[]);
  await assert.rejects(editor.open(id),/Restore|not found/);
  await assert.rejects(binDetails(root,id),/changed/);
  const moves=new Map<string,string>();
  const locations=await discoverLocations(root,undefined,undefined,{target:id,moves});
  await changeBin(root,id,locations,true,moves.get(id));
  assert.equal((await editor.open(id)).name,"Hidden renamed");
});

test("reusing a trashed name keeps the old project hidden and the replacement editable",async t=>{
  const {root,editor}=await setup(t);
  const prior=await editor.create("Review");
  const dir=editor.directory, trash=path.join(root,"system-trash");
  await moveToSystemTrash(root,prior.id,dir,folder=>fs.rename(folder,trash));
  editor.forget(prior.id);
  const replacement=await editor.create("Review");
  assert.equal(editor.directory,dir);
  assert.deepEqual((await editor.list()).map(p=>p.id),[replacement.id]);
  await editor.commit({type:"rename",name:"Final review"},replacement.revision);
  await fs.rename(trash,dir);
  assert.equal((await editor.open(prior.id)).name,"Review");
  assert.equal((await editor.list()).length,2);
});

test("a restored project with a numbered folder can coexist with its replacement",async t=>{
  const {root,editor}=await setup(t);
  const prior=await editor.create("Demo");
  const dir=editor.directory, trash=path.join(root,"system-trash");
  await moveToSystemTrash(root,prior.id,dir,folder=>fs.rename(folder,trash));
  editor.forget(prior.id);
  const current=await editor.create("Demo");
  await fs.rename(trash,dir+" (2)");
  const rows=await editor.list();
  assert.equal(rows.find(p=>p.id===prior.id)?.name,"Demo (2)");
  assert.equal((await editor.open(prior.id)).name,"Demo (2)");
  assert.equal((await editor.open(current.id)).name,"Demo");
});

function interruptMetadata(t:TestContext,root:string,file:string,when:()=>boolean=()=>true){
  const open=fs.open;
  const prefix=path.join(root,".nami-editor",file)+".";
  return t.mock.method(fs,"open",async (...args:Parameters<typeof fs.open>)=>{
    if(String(args[0]).startsWith(prefix) && when()) throw Error("metadata write failed");
    return open(...args);
  });
}

test("Finder rename retries a failed registry write without losing the open session",async t=>{
  const {root,editor}=await setup(t);
  const {id}=await editor.create("First");
  const next=editor.directory+" renamed";
  await fs.rename(editor.directory,next);
  const fault=interruptMetadata(t,root,"projects.json");
  assert.match((await editor.list())[0].unavailable??"",/metadata write failed/);
  fault.mock.restore();
  const saved=JSON.parse(await fs.readFile(path.join(next,"project.nami.json"),"utf8"));
  const row=(await editor.list())[0];
  assert.equal(row.unavailable,undefined);
  assert.equal(row.name,"First renamed");
  assert.equal(editor.directory,next);
  assert.equal(editor.project?.revision,saved.revision);
  assert.equal((await readLocations(root))[id],"NamiCut Projects/First renamed");
  await editor.commit({type:"rename",name:"Next edit"},saved.revision);
  assert.equal((await editor.open(id)).name,"Next edit");
});

for(const file of ["projects.json","bin.json"]) test("Bin recovers after deletion and a failed write to "+file,async t=>{
  const {root,editor}=await setup(t);
  const keep=await editor.create("Keep");
  const {id}=await editor.create("Remove");
  const dir=editor.directory;
  await changeBin(root,id,await discoverLocations(root),false);
  editor.forget(id);
  const {stamp}=await binDetails(root,id);
  const {existsSync}=await import("node:fs");
  const fault=interruptMetadata(t,root,file,()=>!existsSync(dir));
  await assert.rejects(purgeBinProject(root,id,stamp!),/metadata write failed/);
  fault.mock.restore();
  await assert.rejects(fs.access(dir));
  const reopened=new ProjectStore();
  assert.deepEqual((await reopened.setWorkspace(root)).map(p=>p.id),[keep.id]);
  assert.deepEqual(await readBin(root),[]);
  assert.equal((await readLocations(root))[id],undefined);
  assert.equal((await reopened.open(keep.id)).name,"Keep");
});

test("opening the Bin never resumes deleting surviving files after an interrupted purge",async t=>{
  const {root,editor}=await setup(t);
  const {id}=await editor.create("Survivor");
  const dir=editor.directory;
  const file=path.join(dir,"media","recording");
  await fs.writeFile(file,"original");
  await changeBin(root,id,await discoverLocations(root),false);
  editor.forget(id);
  const {stamp}=await binDetails(root,id);
  const unlink=fs.unlink;
  const fault=t.mock.method(fs,"unlink",async (target:Parameters<typeof fs.unlink>[0])=>{
    if(target===file) throw Error("interrupted");
    return unlink(target);
  });
  await assert.rejects(purgeBinProject(root,id,stamp!),/interrupted/);
  fault.mock.restore();
  const reopened=new ProjectStore();
  assert.deepEqual(await reopened.setWorkspace(root),[]);
  assert.equal((await readBin(root))[0].id,id);
  assert.equal(await fs.readFile(file,"utf8"),"original");
  await changeBin(root,id,await discoverLocations(root),true);
  assert.equal((await reopened.open(id)).name,"Survivor");
});

test("Bin cleanup never deletes a new project that reused the folder",async t=>{
  const {root,editor}=await setup(t);
  const {id}=await editor.create("Reuse");
  const dir=editor.directory;
  await changeBin(root,id,await discoverLocations(root),false);
  editor.forget(id);
  const {stamp}=await binDetails(root,id);
  const fault=interruptMetadata(t,root,"projects.json");
  await assert.rejects(purgeBinProject(root,id,stamp!),/metadata write failed/);
  fault.mock.restore();
  const replacement=await editor.create("Reuse");
  assert.equal(editor.directory,dir);
  await fs.writeFile(path.join(dir,"media","take"),"new");
  const reopened=new ProjectStore();
  assert.deepEqual((await reopened.setWorkspace(root)).map(p=>p.id),[replacement.id]);
  assert.deepEqual(await readBin(root),[]);
  assert.equal(await fs.readFile(path.join(dir,"media","take"),"utf8"),"new");
});
