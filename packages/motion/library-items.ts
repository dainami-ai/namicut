import { promises as fs, constants } from "node:fs";
import path from "node:path";
import { parseHTML } from "linkedom";
import { createHash } from "node:crypto";
import { atomic, confined } from "../project-core/store";
import type { Motion } from "../project-core/index";
import { validateLibraryContext, type GuidancePin, type Requirement } from "../project-core/library-context";
import { resolveLibraryItem } from "./catalogue";
import { loadGraphic } from "./portable-graphic";
import { loadTemplate } from "./library";
const hash=(v:Buffer|string)=>createHash("sha256").update(v).digest("hex");
const relative=(v:unknown):string=>{
  if(typeof v!=="string"||!v||v.startsWith("/")||/[\\\x00-\x1f:]/.test(v)||v.split("/").some(p=>!p||p===".."||p==="."))throw new Error("Material must be inside the connected folder");
  return v;
};
export async function loadLibraryGraphic(workspace:string,id:string,destination:string) {
  const {item,file,provenance}=await resolveLibraryItem(workspace,id);
  if(item.kind!=="graphic"||!item.native)throw new Error("This source needs adaptation before it can be added as an editable graphic");
  const manifest=await fs.readFile(file,"utf8"), digest=hash(manifest);
  const folder=path.dirname(file);
  const motion:Motion=path.basename(file)==="template.json"
    ? await loadTemplate({id:item.id,name:item.name,description:item.description,directory:folder,version:item.version||"0.0.0"},destination)
    : await loadGraphic(folder,destination);
  if(motion.package&&Object.keys(provenance).length){motion.package={...motion.package,provenance:{...provenance,...motion.package.provenance}};await atomic(path.join(destination,"motion-sources",motion.package.id,"manifest.json"),motion.package);}
  if(hash(await fs.readFile(file))!==digest)throw new Error("Graphic changed while loading. Retry its preview.");
  const root=parseHTML(motion.source).document.querySelector("[data-composition-id]");
  const width=Number(root?.getAttribute("data-width")||1920),height=Number(root?.getAttribute("data-height")||1080);
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>0)||(item.width!==undefined&&item.width!==width)||(item.height!==undefined&&item.height!==height))throw new Error("Graphic dimensions differ from its source. Correct the package metadata, then retry.");
  return {item:{...item,width,height,aspect:width===height?"square":width>height?"landscape":"portrait"},motion,digest};
}

/** Optional style files beyond the guide. Their role names are stable; the pin stores them as ordinary files. */
const PARTS=[["kit","kit"],["menu","menu"],["sounds","sounds"],["screenLook","screen-look"],["prefs","prefs"]] as const;
export type StyleParts={kit?:any;menu?:any;sounds?:any;screenLook?:any;prefs?:any};
export type StyleSound={id:string;path:string;seconds?:number;group?:string};
const partName=Object.fromEntries(PARTS.map(([key,role])=>[role,key])) as Record<string,keyof StyleParts>;
function parsePart(data:Buffer,name:string) {
  if(data.length>1_000_000)throw new Error(`Style file exceeds 1 MB: ${name}`);
  try {return JSON.parse(data.toString("utf8"));}catch{throw new Error(`${path.posix.basename(name)} is not valid JSON. Fix it, then retry.`);}
}
/** The sound list a style declares, paths relative to the file that lists them. */
function soundList(value:any,listedAt:string):StyleSound[] {
  const files=value?.library?.files;
  if(files===undefined)return [];
  if(!Array.isArray(files)||files.length>500)throw new Error("Style sounds must be a list of up to 500 files");
  const ids=new Set<string>(),out:StyleSound[]=[];
  for(const f of files) {
    if(!f||typeof f.id!=="string"||!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/i.test(f.id)||f.id.length>100)throw new Error("Each style sound needs a short id");
    if(ids.has(f.id))throw new Error(`Duplicate sound id: ${f.id}`);
    ids.add(f.id);
    const file=path.posix.join(path.posix.dirname(listedAt),relative(f.path));
    if(!/\.(wav|mp3|m4a)$/i.test(file))throw new Error(`Style sounds must be wav, mp3 or m4a: ${f.path}`);
    if(f.seconds!==undefined&&!(typeof f.seconds==="number"&&f.seconds>0&&f.seconds<600))throw new Error(`Invalid sound length: ${f.id}`);
    out.push({id:f.id,path:file,...(f.seconds!==undefined?{seconds:f.seconds}:{}),...(typeof f.group==="string"?{group:f.group.slice(0,100)}:{})});
  }
  return out;
}

/** Enumerate only a style's declared guide/materials, never a recursive folder copy. */
export async function readLibraryStyle(workspace:string,id:string) {
  const {item,root,file}=await resolveLibraryItem(workspace,id);
  if(item.kind!=="style")throw new Error("Choose a style");
  const indexed=file.endsWith(".json"), manifest=indexed?JSON.parse(await fs.readFile(file,"utf8")):undefined;
  if(indexed&&manifest.schema!=="namicut.style/1")throw new Error("Unsupported style format");
  const base=path.posix.dirname(item.path),at=(v:unknown)=>path.posix.join(base,relative(v));
  const guide=indexed?at(manifest.guide):item.path;
  const entries=[{path:guide,role:"guide"},...(indexed?[{path:item.path,role:"manifest"}]:[])];
  const parts:StyleParts={};let sounds:StyleSound[]=[];
  for(const [key,role] of PARTS) {
    if(manifest?.[key]===undefined)continue;
    const name=at(manifest[key]);let source:string;
    try {source=await confined(root.path,path.join(root.path,name));}
    catch {throw new Error(`Missing style ${role}: ${name}. Restore it, then retry.`);}
    parts[key]=parsePart(await fs.readFile(source),name);
    entries.push({path:name,role});
    if(key==="sounds")sounds=soundList(parts.sounds,name);
  }
  if(manifest?.materials!==undefined&&!Array.isArray(manifest.materials))throw new Error("Invalid style materials");
  for(const m of manifest?.materials||[]) entries.push({path:at(m.path),role:["reference","font","image","audio","video","other"].includes(m.role)?m.role:"other"});
  for(const s of sounds)entries.push({path:s.path,role:"audio"});
  if(entries.length>1000)throw new Error("Style exceeds 1,000 files");
  const files:{path:string;hash:string;bytes:number;role:string;source:string}[]=[];
  let total=0,text="";
  for(const entry of entries) {
    if(files.some(f=>f.path===entry.path))continue;
    let source:string;
    try {source=await confined(root.path,path.join(root.path,relative(entry.path)));}
    catch {throw new Error(`Missing style ${entry.role}: ${entry.path}. Restore it, then retry.`);}
    const stat=await fs.stat(source);
    if(!stat.isFile()||stat.size>(entry.role==="guide"?1_000_000:64_000_000)||(total+=stat.size)>128_000_000)throw new Error(`Style file exceeds its preview/pinning limit: ${entry.path}`);
    const data=await fs.readFile(source);
    if(entry.role==="guide")text=data.toString("utf8");
    if(partName[entry.role])parts[partName[entry.role]]=parsePart(data,entry.path);
    files.push({...entry,hash:hash(data),bytes:data.length,source});
  }
  return {item,guide,text,files,parts,sounds};
}
export async function pinLibraryStyle(workspace:string,id:string,projectRoot:string):Promise<GuidancePin> {
  return pinGuidance(await readLibraryStyle(workspace,id),projectRoot);
}
export async function pinGuidance(style: Pick<Awaited<ReturnType<typeof readLibraryStyle>>,"item"|"guide"|"text"|"files"> & {requirements?:Requirement[]},projectRoot:string):Promise<GuidancePin> {
  const files=style.files.map(({source,...f})=>f);
  const metadata=JSON.stringify({name:style.item.name,guide:style.guide,files,...(style.requirements?{requirements:style.requirements}:{}),...(style.item.provenance?{provenance:style.item.provenance}:{})});
  const digest=hash(metadata), directory=`library-pins/${digest}`;
  const pin:GuidancePin={ref:{collectionId:style.item.collectionId.slice(style.item.rootId.length+1),itemId:style.item.itemId,version:style.item.version||"0.0.0",digest},name:style.item.name,path:directory,guide:style.guide,manifestHash:hash(metadata),files,...(style.requirements?{requirements:style.requirements}:{}),...(style.item.provenance?{provenance:style.item.provenance}:{})};
  validateLibraryContext({style:pin});
  const parent=path.join(projectRoot,"library-pins");await fs.mkdir(parent,{recursive:true});await confined(projectRoot,parent);
  const target=path.join(projectRoot,directory),stage=await fs.mkdtemp(path.join(parent,".pin-"));
  let reserved=false,published=false;
  try {
    for(const f of style.files) {
      const out=path.join(stage,f.path);await fs.mkdir(path.dirname(out),{recursive:true});
      await fs.copyFile(f.source,out,constants.COPYFILE_EXCL);
      if(hash(await fs.readFile(out))!==f.hash)throw new Error("Style changed during copying. Retry.");
    }
    await fs.writeFile(path.join(stage,"pin.json"),metadata,{flag:"wx"});
    try {await fs.mkdir(target);reserved=true;}catch(e:any){if(e.code!=="EEXIST")throw e;await readPinnedStyle(projectRoot,pin);return pin;}
    await fs.rename(stage,target);published=true;
    return pin;
  } finally {if(!published){await fs.rm(stage,{recursive:true,force:true});if(reserved)await fs.rm(target,{recursive:true,force:true});}}
}
export async function readPinnedStyle(projectRoot:string,pin:GuidancePin) {
  validateLibraryContext({style:pin});
  const folder=await confined(projectRoot,path.join(projectRoot,pin.path));
  const metadata=await fs.readFile(await confined(folder,path.join(folder,"pin.json")),"utf8");
  if(hash(metadata)!==pin.manifestHash||metadata!==JSON.stringify({name:pin.name,guide:pin.guide,files:pin.files,...(pin.requirements?{requirements:pin.requirements}:{}),...(pin.provenance?{provenance:pin.provenance}:{})}))throw new Error("Pinned style metadata changed");
  let text="";const parts:StyleParts={};let sounds:StyleSound[]=[];
  for(const f of pin.files) {
    const file=await confined(folder,path.join(folder,f.path));
    if((await fs.stat(file)).size!==f.bytes||f.bytes>64_000_000)throw new Error(`Pinned style file changed: ${f.path}`);
    const data=await fs.readFile(file);
    if(data.length!==f.bytes||hash(data)!==f.hash)throw new Error(`Pinned style file changed: ${f.path}`);
    if(f.path===pin.guide)text=data.toString("utf8");
    if(partName[f.role])parts[partName[f.role]]=parsePart(data,f.path);
    if(f.role==="sounds")sounds=soundList(parts.sounds,f.path).filter(s=>pin.files.some(x=>x.path===s.path&&x.role==="audio")).map(s=>({...s,path:`${pin.path}/${s.path}`}));
  }
  return {pin,text,files:pin.files,parts,sounds};
}
