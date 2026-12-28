import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { validate } from "./index";
import { managed } from "./folder-names";
import { discoverLocations, readLocations, updateRegistry } from "./project-locations";
import { readBin, trashableFolder } from "./project-trash";
import { atomic, confined, projectRelative } from "./store";

const changed = "The project or its files changed. Reopen the Bin.";
function identity(stat:import("node:fs").Stats) {
  return [stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join("/");
}
type Entry = { file:string; stamp:string; directory:boolean };
type Amounts = { recordings:number; exports:number; other:number };

async function inspect(root:string, id:string) {
  const rows = await readBin(root);
  const item = rows.find(row=>row.id===id);
  if (!item || !/^[a-zA-Z0-9-]+$/.test(id)) throw Error(changed);
  const locations = await discoverLocations(root,undefined,undefined,{target:id});
  const dir = path.join(root,item.relative);
  if (locations[id]!==item.relative || await trashableFolder(root,dir,id,locations)!==dir)
    throw Error(changed);
  const manifest = path.join(dir,"project.nami.json");
  if (await confined(dir,manifest)!==manifest) throw Error(changed);
  const source = await fs.readFile(manifest,"utf8");
  const project = JSON.parse(source);
  validate(project);
  if (project.id!==id || project.revision!==item.revision || project.name!==item.name) throw Error(changed);

  // No following links, nested projects or mounted volumes. Never offer to
  // purge an arbitrary user directory registered with Locate folder.
  const sizes:Amounts = {recordings:0,exports:0,other:0};
  const entries:Entry[] = [];
  const device = (await fs.lstat(path.dirname(dir))).dev;
  async function walk(file:string, kind:keyof Amounts, depth:number) {
    const stat = await fs.lstat(file);
    if (stat.dev!==device || stat.isSymbolicLink() || (!stat.isFile()&&!stat.isDirectory()) ||
        depth>80 || (stat.isFile() && stat.nlink>1)) throw Error("Check linked files in Finder or File Explorer first.");
    if (stat.isDirectory()) {
      for(const name of (await fs.readdir(file)).sort()){
        const child=path.join(file,name);
        if (name.toLowerCase()===".nami-editor" || (depth && name.toLowerCase()==="project.nami.json"))
          throw Error("This folder contains another project or workspace.");
        await walk(child,depth===0 && (name==="recordings"||name==="exports") ? name : kind,depth+1);
      }
    } else sizes[kind]+=stat.size;
    entries.push({file,directory:stat.isDirectory(),stamp:identity(stat)});
  }
  await walk(dir,"other",0);
  const stamp=createHash("sha256").update(JSON.stringify([item,source,entries])).digest("hex");
  return {item,dir,manifest,entries,sizes,stamp};
}

export async function binDetails(root:string,id:string) {
  const {dir,sizes,stamp,item}=await inspect(root,id);
  const thumbnail=path.join(dir,".cache","home-thumbnail.jpg");
  let picture:string|undefined;
  try {
    if (await confined(dir,thumbnail)===thumbnail && (await fs.stat(thumbnail)).size<1000000)
      picture="data:image/jpeg;base64,"+(await fs.readFile(thumbnail)).toString("base64");
  } catch { /* Projects without a cached picture use the default card. */ }
  return {dir,sizes,picture,stamp:managed(root,dir)?stamp:undefined,name:item.name,relative:item.relative};
}

// Called under the workspace queue. Recovery only repairs metadata. It never
// resumes removing files or treats an ordinary missing Bin folder as deleted.
export async function recoverBinCleanup(root:string) {
  const rows=await readBin(root);
  const done=new Set<string>();
  for (const row of rows) {
    if (row.purging!==true || !/^[a-zA-Z0-9-]+$/.test(row.id)) continue;
    const dir=path.join(root,row.relative);
    if (!managed(root,dir) || projectRelative(root,dir)!==row.relative) continue;
    const parent=path.dirname(dir);
    if (await confined(root,parent)!==parent) continue;
    const registry=await readLocations(root);
    if (Object.hasOwn(registry,row.id) && registry[row.id]!==row.relative) continue;
    // A surviving or relocated manifest must stay recoverable. A different
    // project may already have taken the old name. Leave its files alone.
    const listing=new Map<string,unknown>();
    await discoverLocations(root,undefined,listing,{target:row.id});
    if ([...listing.values()].some(p=>(p as {id?:string})?.id===row.id)) continue;
    const info=await fs.lstat(dir).catch(e=>{if(e.code!=="ENOENT")throw e;});
    if (info) {
      if (!info.isDirectory() || await confined(root,dir)!==dir) continue;
      const current=listing.get(path.join(dir,"project.nami.json"));
      if (!current && (await fs.readdir(dir)).length) continue;
    }
    if (registry[row.id]===row.relative) await updateRegistry(root,row.id,null,row.relative);
    done.add(row.id);
  }
  if (!done.size) return rows;
  const next=rows.filter(row=>!done.has(row.id));
  await atomic(path.join(root,".nami-editor","bin.json"),next);
  return next;
}

export async function purgeBinProject(root:string,id:string,expected:string) {
  const {item,dir,manifest,entries,stamp}=await inspect(root,id);
  if(!expected || expected!==stamp || !managed(root,dir)) throw Error(changed);
  const registry=await readLocations(root);
  if (registry[id]!==item.relative) throw Error(changed);
  // Persist intent before any unlink. If the final registry or Bin write
  // fails, the next workspace open or Bin refresh can finish the cleanup.
  const pending=await readBin(root);
  const target=pending.find(row=>row.id===id && row.removedAt===item.removedAt);
  if (!target || target.relative!==item.relative || target.revision!==item.revision) throw Error(changed);
  target.purging=true;
  await atomic(path.join(root,".nami-editor","bin.json"),pending);
  // Only unlink the inspected inventory, children first. Never recursively
  // remove anything which appeared since confirmation. Keep the manifest last.
  for (const entry of entries) {
    if(entry.file===dir || entry.file===manifest) continue;
    if (await confined(root,entry.file)!==entry.file) throw Error(changed);
    const stat=await fs.lstat(entry.file);
    if (entry.directory) await fs.rmdir(entry.file);
    else {
      if (identity(stat)!==entry.stamp) throw Error(changed);
      await fs.unlink(entry.file);
    }
  }
  if ((await fs.readdir(dir)).length!==1 || await confined(root,dir)!==dir) throw Error(changed);
  const stat=await fs.lstat(manifest);
  if (entries.find(e=>e.file===manifest)?.stamp!==identity(stat))
    throw Error(changed);
  await fs.unlink(manifest);
  await fs.rmdir(dir);
  await updateRegistry(root,id,null,item.relative);
  const rows=await readBin(root);
  await atomic(path.join(root,".nami-editor","bin.json"),rows.filter(row=>row.id!==id || row.removedAt!==item.removedAt));
}
