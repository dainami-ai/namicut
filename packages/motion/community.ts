import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { atomic, confined, publishNewDirectory } from "../project-core/store";
import { libraryDestination } from "./instruction-save";
import { loadGraphic } from "./portable-graphic";
import { discoverCollections, privatePackDirectory } from "./catalogue";

export const archiveLimits={compressed:64*1024**2,expanded:256*1024**2,files:1500,decoded:128*1024**2};
const hash=(v:Buffer|string)=>createHash("sha256").update(v).digest("hex");
const slug=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const version=/^\d+\.\d+\.\d+$/;
export type CommunityEntry={id:string;name:string;description:string;author:string;version:string;license:string;source:string;artifact:string;sha256:string;files:{path:string;bytes:number}[];requirements:string[];compatibility:string;bundled?:boolean;fallbackArtifact?:string;
  /** Starter packs show in the Library before they are downloaded. */
  starter?:boolean;bytes?:number;cover?:string;category?:string;portrait?:boolean;inputs?:{label:string;required:boolean}[]};
/** Starter packs land in the workspace's own private packs. Other collections need a folder the user chose. */
const destination=async(workspace:string,rootId:string)=>rootId==="private"?{id:rootId,path:await privatePackDirectory(workspace,true)}:libraryDestination(workspace,rootId);
function safePath(value:unknown):asserts value is string {
  if(typeof value!=="string"||!value||value.length>1000||/[\\:\x00-\x1f]/.test(value)||value.split('/').some(p=>!p||p==='.'||p==='..')||value.startsWith('/')||value.split('/').some(p=>p.startsWith('.namicut')))throw new Error("Unsafe archive path");
}
function keys(v:any,allowed:string[]) {if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).some(k=>!allowed.includes(k)))throw new Error("Invalid archive fields");}
export function decodeCommunityArchive(bytes:Buffer,expected?:string) {
  if(bytes.length>archiveLimits.compressed)throw new Error("Archive exceeds 64 MB compressed limit");
  if(expected&&hash(bytes)!==expected)throw new Error("Archive checksum mismatch. Retry the download.");
  let envelope:any;try{envelope=JSON.parse(gunzipSync(bytes,{maxOutputLength:archiveLimits.expanded}).toString('utf8'));}catch{throw new Error('This is not a valid NamiCut archive, or it exceeds the expanded size limit. Choose a .namicutpack file or download it again.');}
  keys(envelope,['schema','files']);
  if(envelope.schema!=='namicut.archive/1'||!Array.isArray(envelope.files)||!envelope.files.length||envelope.files.length>archiveLimits.files)throw new Error("Unsupported archive or file count");
  const seen=new Set<string>();let size=0;
  const files:{path:string;data:Buffer}[]=envelope.files.map((f:any)=>{
    keys(f,['path','encoding','bytes','hash','data']);safePath(f.path);
    const normalized=f.path.normalize('NFC').toLowerCase();
    if(seen.has(normalized))throw new Error("Duplicate archive path");seen.add(normalized);
    if(f.encoding!=='base64'||typeof f.data!=='string'||!Number.isSafeInteger(f.bytes)||f.bytes<0||!/^[a-f0-9]{64}$/.test(f.hash))throw new Error("Invalid archive file");
    const data=Buffer.from(f.data,'base64');
    if(data.toString('base64')!==f.data||data.length!==f.bytes||hash(data)!==f.hash)throw new Error("File size or checksum mismatch");
    size+=data.length;if(size>archiveLimits.decoded)throw new Error("Archive exceeds 128 MB decoded limit");
    return {path:f.path,data};
  });
  const indexFile=files.find(f=>f.path==='collection.json');if(!indexFile)throw new Error("Archive needs collection.json");
  const index=JSON.parse(indexFile.data.toString());
  if(index.schema!=='namicut.collection/1'||typeof index.id!=='string'||!slug.test(index.id)||typeof index.version!=='string'||!version.test(index.version)||!Array.isArray(index.items)||!index.items.length)throw new Error("Invalid collection index");
  const ids=new Set<string>();
  for(const item of index.items){safePath(item.manifest);if(!slug.test(item.id)||ids.has(item.id)||!version.test(item.version)||!['graphic','style','instruction','material','scene'].includes(item.kind)||!files.some(f=>f.path===item.manifest))throw new Error("Invalid collection item");ids.add(item.id);}
  return {files,index,digest:hash(bytes)};
}
export function encodeCommunityArchive(files:{path:string;data:Buffer}[]) {
  // Locally indexed collections can omit the overall version. Infer it only
  // for a single unambiguous release. Keep incoming archive validation strict.
  files=files.map(f=>{
    if(f.path!=="collection.json")return f;
    const index=JSON.parse(f.data.toString());
    if(index.version!==undefined||!Array.isArray(index.items)||!index.items.length)return f;
    const versions=new Set(index.items.map((i:any)=>i?.version));
    if(versions.size!==1)return f;
    return {...f,data:Buffer.from(JSON.stringify({...index,version:index.items[0]?.version}))};
  });
  const bytes=gzipSync(JSON.stringify({schema:'namicut.archive/1',files:files.map(f=>({path:f.path,encoding:'base64',bytes:f.data.length,hash:hash(f.data),data:f.data.toString('base64')}))}));
  decodeCommunityArchive(bytes);return bytes;
}
export function communityRedirectAllowed(from:URL,to:URL) {
  if(to.protocol!=='https:'||to.username||to.password||to.port)return false;
  const release=from.origin==='https://github.com'&&/^\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+$/.test(from.pathname);
  return (release||from.origin==='https://release-assets.githubusercontent.com')&&to.hostname==='release-assets.githubusercontent.com';
}
export async function fetchCommunityArchive(entry:CommunityEntry,bundledRoot:string,signal?:AbortSignal,preferIncluded=false) {
  signal?.throwIfAborted();
  let bytes:Buffer;
  const included=async(name:string)=>{safePath(name);return fs.readFile(await confined(bundledRoot,path.join(bundledRoot,name)));};
  if(entry.bundled||preferIncluded&&entry.fallbackArtifact){bytes=await included(entry.bundled?entry.artifact:entry.fallbackArtifact!);}
  else {
    let url=new URL(entry.artifact);if(url.protocol!=='https:'||url.username||url.password)throw new Error("Community downloads require HTTPS without credentials");
    let response:Response|undefined;
    try {
      for(let redirects=0;;redirects++){
        response=await fetch(url,{signal,redirect:'manual',cache:'no-store'});
        if(![301,302,303,307,308].includes(response.status))break;
        const location=response.headers.get('location');await response.body?.cancel();
        let next:URL|null=null;
        try {next=location?new URL(location,url):null;}catch{throw new Error('Download redirect is not permitted');}
        if(redirects>=3||!next||!communityRedirectAllowed(url,next))throw new Error('Download redirect is not permitted');
        url=next;
      }
    } catch(error) {
      signal?.throwIfAborted();
      // Only unavailable transport uses the identical included starter copy.
      // HTTP, redirect, checksum and archive failures must remain visible.
      if(!(error instanceof TypeError)||!entry.fallbackArtifact)throw error;
      response=undefined;
      bytes=await included(entry.fallbackArtifact);
    }
    if(response){
    if(!response.ok||!response.body)throw new Error(`Download failed (${response.status}). Retry when connected.`);
    const chunks:Buffer[]=[];let count=0;
    for await(const chunk of response.body as any){signal?.throwIfAborted();count+=chunk.length;if(count>archiveLimits.compressed)throw new Error("Archive exceeds 64 MB compressed limit");chunks.push(Buffer.from(chunk));}bytes=Buffer.concat(chunks);
    }
  }
  signal?.throwIfAborted();const decoded=decodeCommunityArchive(bytes!,entry.sha256);
  if(decoded.index.id!==entry.id||decoded.index.version!==entry.version)throw new Error("Catalogue and archive identity differ");
  return bytes!;
}
export async function installedCommunity(workspace:string,rootId:string,id:string) {
  if(!slug.test(id))throw new Error("Invalid collection ID");
  const root=await destination(workspace,rootId);
  try {const bytes=await fs.readFile(await confined(root.path,path.join(root.path,id,'collection.json')));return {index:JSON.parse(bytes.toString()),digest:hash(bytes)};}
  catch(e:any){if(e.code==='ENOENT')return {index:null,digest:null};throw e;}
}
/** The archive is data. No author script, npm command, or lifecycle hook runs. */
export async function installCommunity(workspace:string,rootId:string,bytes:Buffer,expectedIndexDigest:string|null,signal?:AbortSignal) {
  const pack=decodeCommunityArchive(bytes);signal?.throwIfAborted();
  const root=await destination(workspace,rootId);
  if(await fs.access(path.join(root.path,'collection.json')).then(()=>true,()=>false))throw new Error('Choose a library folder that contains collections, rather than a collection itself');
  const collection=path.join(root.path,pack.index.id);
  await fs.mkdir(collection,{recursive:true});await confined(root.path,collection);
  const lock=await fs.open(path.join(collection,'.namicut-write-lock'),'wx').catch(()=>{throw new Error("Another collection save is in progress. Retry.")});
  let stage='',reserved=false,published=false,target='';
  try {
    const current=await installedCommunity(workspace,rootId,pack.index.id);
    if(current.index?.community?.archiveHash===pack.digest)return {id:pack.index.id,version:pack.index.version,alreadyInstalled:true};
    if(current.digest!==expectedIndexDigest)throw new Error("Collection changed. Review the installed version and retry.");
    if(current.index){const old=current.index.version.split('.').map(Number),next=pack.index.version.split('.').map(Number);if((next[0]-old[0]||next[1]-old[1]||next[2]-old[2])<=0)throw new Error("Choose a newer collection version");}
    const versions=path.join(collection,'versions');await fs.mkdir(versions,{recursive:true});await confined(root.path,versions);
    stage=await fs.mkdtemp(path.join(collection,'.namicut-stage-'));
    for(const file of pack.files){signal?.throwIfAborted();const out=path.join(stage,file.path);await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,file.data,{flag:'wx'});}
    const discovered=await discoverCollections({id:'validation',name:pack.index.name,path:stage});
    if(discovered.length!==1||discovered[0].issues.length||!pack.index.items.every((i:any)=>discovered[0].items.some(d=>d.itemId===i.id)))throw new Error('Collection validation failed: '+discovered.flatMap(c=>c.issues).join('; '));
    const validation=await fs.mkdtemp(path.join(collection,'.namicut-validation-'));
    try {
      for(const item of discovered[0].items) {
        signal?.throwIfAborted();
        if(item.kind==='graphic'&&item.native)await loadGraphic(path.dirname(path.join(stage,item.path)),validation,path.basename(item.path));
        if(item.contentPath)await confined(stage,path.join(stage,item.contentPath));
      }
    } finally {await fs.rm(validation,{recursive:true,force:true});}
    signal?.throwIfAborted();
    target=path.join(versions,pack.index.version);await publishNewDirectory(stage,target);reserved=true;stage='';
    const index={...pack.index,items:pack.index.items.map((i:any)=>({...i,manifest:`versions/${pack.index.version}/${i.manifest}`})),community:{archiveHash:pack.digest}};
    signal?.throwIfAborted();await atomic(path.join(collection,'collection.json'),index);published=true;
    return {id:pack.index.id,version:pack.index.version,alreadyInstalled:false};
  } finally {if(stage)await fs.rm(stage,{recursive:true,force:true});if(reserved&&!published)await fs.rm(target,{recursive:true,force:true});await lock.close();await fs.rm(path.join(collection,'.namicut-write-lock'),{force:true});}
}

export async function communityPreview(bytes:Buffer,destination:string) {
  const pack=decodeCommunityArchive(bytes),source=await fs.mkdtemp(path.join(destination,'.community-source-'));
  try {
    for(const f of pack.files){const target=path.join(source,f.path);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,f.data,{flag:'wx'});}
    const collection=(await discoverCollections({id:'preview',name:pack.index.name,path:source}))[0];
    const graphic=collection.items.find(i=>i.kind==='graphic'&&i.native);
    return graphic?await loadGraphic(path.dirname(path.join(source,graphic.path)),destination,path.basename(graphic.path)):null;
  } finally {await fs.rm(source,{recursive:true,force:true});}
}
