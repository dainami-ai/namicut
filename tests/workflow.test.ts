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
