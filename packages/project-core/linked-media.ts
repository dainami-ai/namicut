import { promises as fs, createReadStream, constants } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { inside } from "./files";
import { approvedFile, type AssetRoot } from "./asset-roots";
import { confined, projectRelative } from "./store";
import type { Asset, Project } from "./index";
export async function fileHash(file:string,onBytes?:(bytes:number)=>void) {
  const hash=createHash("sha256");let bytes=0;
  for await(const data of createReadStream(file)){hash.update(data);onBytes?.(bytes+=data.length);}
  return hash.digest("hex");
}
export async function linkedReference(file:string,roots:AssetRoot[]):Promise<NonNullable<Asset["linked"]>> {
  const real=await approvedFile(roots,file),root=roots.filter(r=>real===r.path||(!r.kind&&inside(r.path,real))).sort((a,b)=>b.path.length-a.path.length)[0];
  if(!root)throw new Error("Connect this media folder before linking its files");
  const before=await fs.stat(real),hash=await fileHash(real),after=await fs.stat(real);
  if(before.size!==after.size || before.mtimeMs!==after.mtimeMs)throw new Error("Source changed during import; retry");
  return {rootId:root.id,relative:projectRelative(root.path,real),realPath:real,size:after.size,mtimeMs:after.mtimeMs,hash};
}
export async function resolveAssetFile(projectRoot:string,asset:Asset,roots:AssetRoot[]=[]) {
  if(!asset.linked)return confined(projectRoot,path.resolve(projectRoot,asset.path));
  const link=asset.linked,grant=roots.find(r=>r.id===link.rootId);
  if(!grant)throw new Error(`Reconnect the approved media folder for ${asset.name}`);
  const file=await approvedFile(roots,path.resolve(grant.path,link.relative));
  if(file!==link.realPath)throw new Error(`Media link changed: ${asset.name}. Locate the original source.`);
  const stat=await fs.stat(file);
  if(stat.size!==link.size || stat.mtimeMs!==link.mtimeMs)throw new Error(`Source changed: ${asset.name}. Relink the original or import the changed file as new media.`);
  return file;
}
/** Export only reads a verified fixed copy, even if a linked source changes halfway through encoding. */
export async function snapshotLinkedAssets(p:Project,dir:string,roots:AssetRoot[]):Promise<Project> {
  if(!p.assets.some(a=>a.linked))return p;
  const copy=structuredClone(p),folder=path.join(dir,".cache","linked");await fs.mkdir(folder,{recursive:true});
  for(const a of copy.assets){
    if(!a.linked)continue;
    const source=await resolveAssetFile(dir,a,roots),target=path.join(folder,a.linked.hash+path.extname(source));
    try{await fs.copyFile(source,target,constants.COPYFILE_EXCL|constants.COPYFILE_FICLONE);}catch(e:any){if(e.code!=="EEXIST")throw e;}
    if(await fileHash(target)!==a.linked.hash)throw new Error(`Linked snapshot differs from imported source: ${a.name}`);
    a.path=projectRelative(dir,target);delete a.linked;
  }
  return copy;
}
