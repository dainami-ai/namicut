import { promises as fs, constants } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { atomic, confined, publishNewDirectory } from "../project-core/store";
import { samePath } from "../project-core/files";
import { connectRoot, libraryRoots } from "./catalogue";
import { readLibraryInstruction } from "./instruction-source";
import { validateRequirements, type Requirement } from "../project-core/library-context";
const hash=(v:string|Buffer)=>createHash("sha256").update(v).digest("hex");
const canonical=(v:any):string=>JSON.stringify(v,(_,x)=>x&&typeof x==="object"&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const configFile=(w:string)=>path.join(w,".nami-editor/workspace.json");
const slug=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
async function indexAt(folder:string) {
  const file=path.join(folder,"collection.json");
  try {const resolved=await confined(folder,file);if((await fs.stat(resolved)).size>4_000_000)throw new Error("Collection index exceeds 4 MB");const bytes=await fs.readFile(resolved);const index=JSON.parse(bytes.toString());if(index.schema!=="namicut.collection/1"||!Array.isArray(index.items))throw new Error("Unsupported destination collection");return {index,digest:hash(bytes)};}
  catch(e:any){if(e.code==="ENOENT")return {index:null,digest:null};throw e;}
}
/** Called only by the UI after the user chooses a save destination. Read grants do not confer write access. */
export async function grantInstructionDestination(workspace:string,folder:string) {
  const root=await connectRoot(workspace,folder);
  const file=await confined(workspace,configFile(workspace)),config=JSON.parse(await fs.readFile(file,"utf8"));
  config.libraryWriteRoots=[...new Set([...(config.libraryWriteRoots||[]),root.id])];await atomic(file,config);
  return {...root,...await indexAt(root.path)};
}
export async function libraryDestination(workspace:string,id:string) {
  const config=JSON.parse(await fs.readFile(await confined(workspace,configFile(workspace)),"utf8"));
  const root=(await libraryRoots(workspace)).find(r=>r.id===id&&!r.hidden);
  if(!root||!config.libraryWriteRoots?.includes(id))throw new Error("Choose a writable library folder in NamiCut first");
  if(!samePath(await fs.realpath(root.path),root.path))throw new Error("Save folder moved. Choose it again.");
  return root;
}
export type InstructionSaveRequest = {destinationRootId:string;collectionId:string;itemId:string;name:string;version:string;expectedIndexDigest:string|null;text:string;sourceId?:string;requirements?:Requirement[]};
export async function planInstructionSave(workspace:string,r:InstructionSaveRequest) {
  if(!r||![r.collectionId,r.itemId].every(v=>typeof v==="string"&&v.length<=100&&slug.test(v))||typeof r.name!=="string"||!r.name.trim()||r.name.length>200||!/^\d+\.\d+\.\d+$/.test(r.version)||typeof r.text!=="string"||!r.text.trim()||Buffer.byteLength(r.text)>1_000_000)throw new Error("Give instructions a name, text, valid IDs and a major.minor.patch version");
  validateRequirements(r.requirements);
  const root=await libraryDestination(workspace,r.destinationRootId),current=await indexAt(root.path);
  if(current.digest!==r.expectedIndexDigest)throw new Error("Collection changed. Choose the folder again and review the new version.");
  if(current.index&&current.index.id!==r.collectionId)throw new Error("Collection ID differs from the chosen folder");
  if(current.index?.items.length>=10000)throw new Error("Collection exceeds 10,000 items");
  const previous=current.index?.items.find((i:any)=>i.id===r.itemId);
  if(previous && (previous.kind!=="instruction" || compareVersion(r.version,previous.version)<=0))throw new Error("Use a newer version or a different item ID for this copy");
  const source=r.sourceId?await readLibraryInstruction(workspace,r.sourceId):undefined;
  const requirements=(r.requirements??source?.requirements??[]).map(r=>({...r,...(r.path?{path:`materials/${r.path}`}:{})}));
  const files=(source?.files||[]).filter(f=>!["guide","manifest"].includes(f.role)).map(f=>({...f,path:`materials/${f.path}`}));
  const manifest={schema:"namicut.instruction/1",id:r.itemId,version:r.version,name:r.name.trim(),entry:"SKILL.md",requirements,
    materials:files.map(f=>({path:f.path,role:f.role==="requirement"?"other":f.role})),
    ...(source?{provenance:{...source.item.provenance,sourceItem:source.item.itemId,sourceVersion:source.item.version||"0.0.0",sourceDigest:source.digest}}:{})};
  return {workspace,request:{...r},sourceDigest:source?.digest,files,manifest,contentDigest:hash(canonical({manifest,text:r.text,files:files.map(({source,...f})=>f)})),expiresAt:Date.now()+600000};
}
function compareVersion(a:string,b:string) {const x=a.split('.').map(Number),y=String(b).split('.').map(Number);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];}
export type InstructionSavePlan=Awaited<ReturnType<typeof planInstructionSave>>;
export async function saveInstruction(plan:InstructionSavePlan,intent:string,requestId:string) {
  if(intent!=="save"||typeof requestId!=="string"||!requestId||requestId.length>200)throw new Error("Explicit save intent and a request ID are required");
  if(Date.now()>plan.expiresAt)throw new Error("Save preview expired. Review it again.");
  const r=plan.request,root=await libraryDestination(plan.workspace,r.destinationRootId);
  const versionPath=`skills/${r.itemId}/${r.version}`,target=path.join(root.path,versionPath),receipt={requestId,contentDigest:plan.contentDigest};
  let lock:Awaited<ReturnType<typeof fs.open>>;
  try {lock=await fs.open(path.join(root.path,".namicut-write-lock"),"wx");}catch(e:any){if(e.code==="EEXIST")throw new Error("Another save is in progress. Retry when it finishes.");throw e;}
  let stage="",published=false,reserved=false;
  try {
    const current=await indexAt(root.path);
    try {
      const existing=JSON.parse(await fs.readFile(await confined(root.path,path.join(target,".namicut-receipt.json")),"utf8"));
      if(existing.requestId===requestId&&existing.contentDigest===plan.contentDigest&&current.index?.items.some((i:any)=>i.id===r.itemId&&i.version===r.version))return {ref:{collectionId:r.collectionId,itemId:r.itemId,version:r.version,digest:plan.contentDigest},indexDigest:current.digest,path:versionPath};
      throw new Error("This version already exists. Choose a newer version.");
    } catch(e:any){if(e.code!=="ENOENT")throw e;}
    if(current.digest!==r.expectedIndexDigest)throw new Error("Collection changed since preview. Review the save again.");
    if(r.sourceId&&(await readLibraryInstruction(plan.workspace,r.sourceId)).digest!==plan.sourceDigest)throw new Error("Source instructions changed since preview. Review the copy again.");
    let parent=root.path;
    for(const part of ["skills",r.itemId]) {
      parent=path.join(parent,part);
      try {await fs.mkdir(parent);}catch(e:any){if(e.code!=="EEXIST")throw e;}
      await confined(root.path,parent);
    }
    stage=await fs.mkdtemp(path.join(root.path,".namicut-stage-"));
    await fs.writeFile(path.join(stage,"SKILL.md"),r.text,{flag:"wx"});
    for(const f of plan.files) {
      const out=path.join(stage,f.path);await fs.mkdir(path.dirname(out),{recursive:true});await fs.copyFile(f.source,out,constants.COPYFILE_EXCL);
      if(hash(await fs.readFile(out))!==f.hash)throw new Error("Source material changed during saving. Review the copy again.");
    }
    await fs.writeFile(path.join(stage,"instruction.json"),canonical(plan.manifest),{flag:"wx"});
    await fs.writeFile(path.join(stage,".namicut-receipt.json"),JSON.stringify(receipt),{flag:"wx"});
    if(await fs.readFile(path.join(stage,"SKILL.md"),"utf8")!==r.text)throw new Error("Saved instruction text differs from the preview");
    // Refuse an occupied version; the collection index is the publication point.
    await publishNewDirectory(stage,target);reserved=true;stage="";
    const index=current.index||{schema:"namicut.collection/1",id:r.collectionId,version:"1.0.0",name:r.collectionId,items:[]};
    index.items=[...index.items.filter((i:any)=>i.id!==r.itemId),{id:r.itemId,kind:"instruction",version:r.version,manifest:`${versionPath}/instruction.json`}];
    await atomic(path.join(root.path,"collection.json"),index);published=true;
    return {ref:{collectionId:r.collectionId,itemId:r.itemId,version:r.version,digest:plan.contentDigest},indexDigest:(await indexAt(root.path)).digest,path:versionPath};
  } finally {
    if(stage)await fs.rm(stage,{recursive:true,force:true});
    if(reserved&&!published)await fs.rm(target,{recursive:true,force:true});
    // Only this transaction owns the lock and its unpublished version.
    await lock.close();await fs.unlink(path.join(root.path,".namicut-write-lock"));
  }
}
