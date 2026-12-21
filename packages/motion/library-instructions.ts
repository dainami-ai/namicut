import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { confined } from "../project-core/store";
import type { Project } from "../project-core";
import { guidanceRelative, validateRequirements, type Requirement, type GuidancePin } from "../project-core/library-context";
import { resolveLibraryItem, type LibraryRoot } from "./catalogue";
import { pinGuidance, readPinnedStyle } from "./library-items";
const hash=(b:Buffer|string)=>createHash("sha256").update(b).digest("hex");
export type RequirementResult = Requirement & { status:"available"|"missing"|"unsupported"|"unknown"; evidence:string };
const local=(r:Requirement)=>r.kind==="file"||r.kind==="font";
const rel=(v:unknown)=>{if(!guidanceRelative(v))throw new Error("Instruction dependency must be a relative file inside its folder");return v;};
export function requirementResults(requirements:Requirement[],files:GuidancePin["files"]):RequirementResult[] {
  return requirements.map(r=>{
    if(local(r)) {
      const f=files.find(f=>f.path===r.path);
      return {...r,status:!r.path?"unsupported":f?"available":"missing",evidence:!r.path?"No local file path declared":f?`Verified file · SHA-256 ${f.hash}`:`File unavailable: ${r.path}`};
    }
    if(r.kind==="runtime")return {...r,status:r.runtime==="hyperframes/1"?"available":"unsupported",evidence:r.runtime==="hyperframes/1"?"Built-in NamiCut graphics runtime":"Runtime is not supported by NamiCut"};
    return {...r,status:"unknown",evidence:"Not verified by NamiCut. Your external agent must check its tools and access."};
  });
}
/** Reads explicit files only; prose is never parsed into executable steps or inferred connections. */
export async function readLibraryInstruction(workspace:string,id:string,builtin?:LibraryRoot) {
  const {item,root,file}=await resolveLibraryItem(workspace,id,builtin);
  if(item.kind!=="instruction")throw new Error("Choose instructions");
  const indexed=item.path.endsWith(".json");
  const initial=await fs.readFile(file);if(initial.length>1_000_000)throw new Error("Instructions exceed the 1 MB limit");
  const manifest=indexed?JSON.parse(initial.toString("utf8")):null;
  if(indexed&&manifest.schema!=="namicut.instruction/1")throw new Error("Unsupported instruction format; browse its source files instead");
  const base=path.posix.dirname(item.path),inside=(s:unknown)=>path.posix.join(base,rel(s));
  const guide=indexed?inside(manifest.entry):item.path;
  validateRequirements(manifest?.requirements);
  const requirements:Requirement[]=(manifest?.requirements||[]).map((r:Requirement)=>({...r,...(r.path?{path:inside(r.path)}:{})}));
  const entries=[{path:guide,role:"guide"},...(indexed?[{path:item.path,role:"manifest"}]:[])];
  if(manifest?.materials!==undefined&&!Array.isArray(manifest.materials))throw new Error("Invalid instruction materials");
  for(const m of manifest?.materials||[])entries.push({path:inside(m.path),role:["reference","font","image","audio","video","other"].includes(m.role)?m.role:"other"});
  // An available declared local requirement is part of the snapshot; a missing requirement stays a fact to resolve.
  for(const r of requirements)if(local(r)&&r.path) {
    try {await confined(root.path,path.join(root.path,r.path));entries.push({path:r.path,role:"requirement"});}
    catch { /* Missing or inaccessible files never grant access. */ }
  }
  if(entries.length>1000)throw new Error("Instructions exceed 1,000 files");
  const files:{path:string;role:string;source:string;hash:string;bytes:number}[]=[];
  let total=0,text="";
  for(const e of entries) {
    if(files.some(f=>f.path===e.path))continue;
    let source:string;
    try {source=await confined(root.path,path.join(root.path,e.path));}catch {throw new Error(`Missing instruction ${e.role}: ${e.path}. Restore it, then retry.`);}
    const stat=await fs.stat(source);
    if(!stat.isFile()||stat.size>(e.role==="guide"?1_000_000:64_000_000)||(total+=stat.size)>128_000_000)throw new Error(`Instruction file exceeds its pinning limit: ${e.path}`);
    const data=await fs.readFile(source);
    if(e.role==="guide")text=data.toString("utf8");
    files.push({...e,source,hash:hash(data),bytes:data.length});
  }
  if(hash(await fs.readFile(file))!==hash(initial))throw new Error("Instructions changed while reading. Retry.");
  const digest=hash(JSON.stringify({name:item.name,guide,files:files.map(({source,...f})=>f),requirements}));
  return {item,guide,text,files,requirements,digest,checks:requirementResults(requirements,files)};
}
export async function pinLibraryInstruction(workspace:string,id:string,projectRoot:string,expectedDigest?:string,builtin?:LibraryRoot) {
  const instruction=await readLibraryInstruction(workspace,id,builtin);
  if(expectedDigest&&instruction.digest!==expectedDigest)throw new Error("Instructions changed since preview. Refresh and review them before selecting.");
  return pinGuidance(instruction,projectRoot);
}
export async function readProjectContext(project:Project,projectRoot:string) {
  const read=async(pin:GuidancePin)=>{
    const result=await readPinnedStyle(projectRoot,pin);
    return {...result,requirements:requirementResults(pin.requirements||[],result.files)};
  };
  const style=project.library?.style?await read(project.library.style):undefined;
  const instructions=await Promise.all((project.library?.instructions||[]).map(read));
  const selected=[...(style?[style]:[]),...instructions];
  return {projectId:project.id,revision:project.revision,style,instructions,
    materials:selected.flatMap(v=>v.files.filter(f=>!["guide","manifest"].includes(f.role)).map(f=>({...f,path:`${v.pin.path}/${f.path}`,owner:v.pin.ref}))),
    requirements:selected.flatMap(v=>v.requirements.map(r=>({...r,owner:v.pin.ref}))),
  };
}
