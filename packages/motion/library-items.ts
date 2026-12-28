import { promises as fs, constants } from "node:fs";
import path from "node:path";
import { parseHTML } from "linkedom";
import { createHash } from "node:crypto";
import { atomic, confined } from "../project-core/store";
import { graphicPreferences, styleLessons, withGraphicDefaults } from "./style-prefs";
import { graphicSettings } from "../project-core/graphic-matches";
import { validateVariables } from "./source-package";
import { graphicControls, needsGraphicFit } from "./graphic-controls";
import type { Project, Motion } from "../project-core/index";
import { validateLibraryContext, type GuidancePin, type Requirement } from "../project-core/library-context";
import { resolveLibraryItem } from "./catalogue";
import { collectPack, packSource, pinMetadata, verifiedFile, verifiedFolder } from "./style-pack";
import { loadGraphic } from "./portable-graphic";
import { loadTemplate } from "./library";
const hash=(v:Buffer|string)=>createHash("sha256").update(v).digest("hex");
const relative=(v:unknown):string=>{
  if(typeof v!=="string"||!v||v.startsWith("/")||/[\\\x00-\x1f:]/.test(v)||v.split("/").some(p=>!p||p===".."||p==="."))throw new Error("Material must be inside the connected folder");
  return v;
};
export async function loadLibraryGraphic(workspace: string, id: string, destination: string,
    style?: GuidancePin, projectRoot = destination) {
  const { item, file, provenance } = await packSource(projectRoot, style, id) ?? await resolveLibraryItem(workspace, id);
  if (item.kind !== "graphic" || !item.native)
    throw new Error("This source needs adaptation. Choose an editable graphic from the library.");
  const manifest = await fs.readFile(file, "utf8");
  const folder = path.dirname(file);
  const legacy = path.basename(file) === "template.json" && JSON.parse(manifest).schema !== "namicut.graphic/1";
  const motion: Motion = legacy
    ? await loadTemplate({ id: item.id, name: item.name, description: item.description, directory: folder, version: item.version || "0.0.0" }, destination)
    : await loadGraphic(folder, destination, path.basename(file));
  try {
    if (motion.package && Object.keys(provenance).length) {
      motion.package = { ...motion.package, provenance: { ...provenance, ...motion.package.provenance } };
      await atomic(path.join(destination, "motion-sources", motion.package.id, "manifest.json"), motion.package);
    }
    if (await fs.readFile(file, "utf8") !== manifest || (item.version && motion.templateVersion !== item.version))
      throw new Error("Graphic changed while loading. Retry its preview.");
    // Portable manifests hash every dependency. Legacy templates inline their dependencies at load time.
    const digest = hash(JSON.stringify([item.id, manifest, motion.package ? null : motion.source]));
    motion.templateId = item.id;
    const root = parseHTML(motion.source).document.querySelector("[data-composition-id]");
    const width = Number(root?.getAttribute("data-width") || 1920), height = Number(root?.getAttribute("data-height") || 1080);
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) ||
        (item.width !== undefined && item.width !== width) || (item.height !== undefined && item.height !== height))
      throw new Error("Graphic dimensions differ from its source. Correct the package metadata, then retry.");
    return { item: { ...item, width, height, aspect: width === height ? "square" : width > height ? "landscape" : "portrait" }, motion, digest };
  } catch (error) {
    if (motion.package) await fs.rm(path.join(destination, "motion-sources", motion.package.id), { recursive: true, force: true });
    throw error;
  }
}

export function describeGraphic({ item, motion, digest }: Awaited<ReturnType<typeof loadLibraryGraphic>>) {
  const { id, name, kind, width, height, aspect, compatibility, collectionId, styles, description, guide, editable } = item;
  return {
    item: { id, name, kind, collectionId, styles, width, height, aspect, compatibility, version: motion.templateVersion, description, ...(editable ? { editable } : {}) }, ...(guide ? { text: guide } : {}),
    digest, duration: motion.duration, controls: graphicControls(motion), parameters: motion.parameters,
    dependencies: motion.package?.files.map(({ path, hash, bytes }) => ({ path, hash, bytes })) ?? [],
    fit: "Native aspect ratio. Set fitToCanvas:true for a different ratio to contain the graphic without cropping.",
  };
}

export function graphicParameters(motion: Motion, overrides: Motion["parameters"] = {}) {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) throw new Error("Supply graphic parameters as an object.");
  const values = { ...motion.parameters, ...overrides };
  try {
    if (motion.package) validateVariables(motion.package.variables, values, { assetRefs: true });
    else for (const [key, value] of Object.entries(overrides)) {
      if (!Object.hasOwn(motion.parameters, key) || typeof value !== typeof motion.parameters[key] ||
          (typeof value === "number" && !Number.isFinite(value))) throw new Error("Invalid graphic control: " + key);
    }
  } catch (error) {
    const keys = graphicControls(motion).map(control => control.id);
    throw new Error((error instanceof Error ? error.message : String(error)) +
      (keys.length ? ". Available controls: " + keys.join(", ") : ". Choose a graphic with editable controls."));
  }
  return values;
}

export function checkGraphic(
  loaded: { motion: Motion; item: { name: string; width?: number; height?: number }; digest?: string },
  request: { digest?: string; version?: string; fitToCanvas?: boolean; parameters?: Motion["parameters"] },
  canvas: Project["canvas"], style?: GuidancePin,
) {
  if ((request.digest !== undefined && request.digest !== loaded.digest) ||
      (request.version !== undefined && request.version !== loaded.motion.templateVersion))
    throw new Error("Graphic changed since preview. Reopen it or read editor_library_get again before adding.");
  if (needsGraphicFit(loaded.item, canvas) && request.fitToCanvas !== true)
    throw new Error("Graphic and video formats differ. Choose Fit to video (fitToCanvas:true) or a matching aspect ratio.");
  const motion = withGraphicDefaults(loaded.motion, style?.graphicDefaults);
  const base = motion.package && graphicSettings(motion);
  return { ...motion, ...(base && Object.keys(base).length ? { graphicBase: base } : {}),
    parameters: graphicParameters(motion, request.parameters) };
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
export async function readLibraryStyle(workspace:string,id:string, standaloneScene = false) {
  const {item,root,file}=await resolveLibraryItem(workspace,id);
  if(item.kind!=="style")throw new Error("Choose a style");
  const indexed=file.endsWith(".json"), initial=indexed?await fs.readFile(file,"utf8"):undefined;
  const manifest=indexed?JSON.parse(initial!):undefined;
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
  const bundle = standaloneScene ? undefined : await collectPack(workspace, item, manifest);
  if (initial !== undefined && (files.find(f => f.path === item.path)?.hash !== hash(initial) || initial !== await fs.readFile(file, "utf8")))
    throw new Error("Style changed while reading. Retry.");
  // Legacy styles also need a stable identity for the Library selection button.
  const all = bundle ? [...files, ...bundle.files] : files;
  if (bundle && (all.length > 1000 || files.some(f => f.path.split("/").includes("pack-items"))))
    throw new Error("Pack exceeds 1,000 files or uses the reserved pack-items folder.");
  const result = {item,guide,text,files:all,parts,sounds,pack:bundle?.pack};
  return {...result, digest:hash(pinMetadata({name:item.name, guide, files:all.map(({source,...f})=>f),
    provenance:item.provenance, pack:bundle?.pack}))};
}
export async function pinLibraryStyle(workspace: string, id: string, projectRoot: string,
    options: { expectedDigest?: string; standaloneScene?: boolean; existing?: GuidancePin } = {}): Promise<GuidancePin> {
  const { existing, expectedDigest, standaloneScene } = options;
  const selection = await readLibraryStyle(workspace, id, standaloneScene);
  // Older clients can still select a standalone style without a digest.
  if ((selection.pack || expectedDigest !== undefined) && selection.digest !== expectedDigest)
    throw new Error("Read the complete style with editor_library_get and supply the current styleDigest before selecting.");
  const pin = await pinGuidance(selection, projectRoot);
  // Reusing a walkthrough in the same project keeps its snapshot, even after a preference changes.
  if (existing && existing.ref.collectionId === pin.ref.collectionId && existing.ref.itemId === pin.ref.itemId &&
      existing.ref.version === pin.ref.version && existing.ref.digest === pin.ref.digest) return existing;
  const [{ defaults }, { rules }] = await Promise.all([graphicPreferences(workspace, pin), styleLessons(workspace, pin)]);
  if (defaults.length) pin.graphicDefaults = defaults;
  if (rules.length) pin.lessons = rules;
  return pin;
}
export async function pinGuidance(style: Pick<Awaited<ReturnType<typeof readLibraryStyle>>,"item"|"guide"|"text"|"files"> & {requirements?:Requirement[];pack?:GuidancePin["pack"]},projectRoot:string):Promise<GuidancePin> {
  const files=style.files.map(({source,...f})=>f);
  const metadata = pinMetadata({name:style.item.name,guide:style.guide,files,requirements:style.requirements,provenance:style.item.provenance,pack:style.pack});
  const digest=hash(metadata), directory=`library-pins/${digest}`;
  const pin:GuidancePin={...(style.pack?{pack:style.pack}:{}),ref:{collectionId:style.item.collectionId.slice(style.item.rootId.length+1),itemId:style.item.itemId,version:style.item.version||"0.0.0",digest},name:style.item.name,path:directory,guide:style.guide,manifestHash:hash(metadata),files,...(style.requirements?{requirements:style.requirements}:{}),...(style.item.provenance?{provenance:style.item.provenance}:{})};
  validateLibraryContext({style:pin});
  const parent=path.join(projectRoot,"library-pins");await fs.mkdir(parent,{recursive:true});await confined(projectRoot,parent);
  const target=path.join(projectRoot,directory);
  let reserved=false,published=false;
  try {
    try {await fs.mkdir(target);reserved=true;}catch(e:any){if(e.code!=="EEXIST")throw e;await readPinnedStyle(projectRoot,pin,true);return pin;}
    for(const f of style.files) {
      const out=path.join(target,f.path);await fs.mkdir(path.dirname(out),{recursive:true});
      await fs.copyFile(f.source,out,constants.COPYFILE_EXCL);
      if(hash(await fs.readFile(out))!==f.hash)throw new Error("Style changed during copying. Retry.");
    }
    await fs.writeFile(path.join(target,"pin.json"),metadata,{flag:"wx"});
    published=true;
    return pin;
  } finally {if(!published&&reserved)await fs.rm(target,{recursive:true,force:true}).catch(()=>{});}
}
export async function readPinnedStyle(projectRoot:string,pin:GuidancePin,verifyAll=false) {
  const folder = await verifiedFolder(projectRoot, pin);
  let text="";const parts:StyleParts={};let sounds:StyleSound[]=[];
  for(const f of pin.files) {
    if (pin.pack && f.role === "pack" && !verifyAll) continue;
    const data = await verifiedFile(folder, f);
    if(f.path===pin.guide)text=data.toString("utf8");
    if(partName[f.role])parts[partName[f.role]]=parsePart(data,f.path);
    if(f.role==="sounds")sounds=soundList(parts.sounds,f.path).filter(s=>pin.files.some(x=>x.path===s.path&&x.role==="audio")).map(s=>({...s,path:`${pin.path}/${s.path}`}));
  }
  const pictures = pin.files.filter(f => f.role === "image").map(f => `${pin.path}/${f.path}`);
  if (pin.pack) {
    const { pack, ...summary } = pin;
    const files = pin.files.filter(f => f.role !== "pack");
    return {pin:{...summary,files},text,files,parts,sounds,pictures};
  }
  return {pin,text,files:pin.files,parts,sounds,pictures};
}
