import { moveFile } from "../project-core/files";
import { checkOperation } from "../project-core/operation-scope";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { confined, type ProjectStore } from "../project-core/store";
import { privatePackDirectory } from "./catalogue";
import { archiveLimits, encodeCommunityArchive } from "./community";
import { graphicSettings } from "../project-core/graphic-matches";
import type { Motion } from "../project-core";
import { readLibraryStyle } from "./library-items";
import { loadSourcePackage, validateVariables } from "./source-package";
import { saveGraphic, type GraphicManifest } from "./portable-graphic";
import { draftPack, prose } from "./private-pack";

type Choice = { clipId: string; name: string; when: string; kind: "graphic" | "scene" | "transition" };
type Kit = { name: string; purpose?: string; look: string; workflow: string; components: Choice[];
  sounds?: { assetId: string; name: string; when: string }[]; previousStyleId?: string };

const hash = (v: Buffer | string) => createHash("sha256").update(v).digest("hex");

// An inline clip has no dependency root. Give the loader only the source itself,
// never the project directory or neighbouring drafts.
async function prepareInline(motion: Motion, temp: string) {
  const root = await fs.mkdtemp(path.join(temp, "inline-"));
  const entry = path.join(root, "index.html");
  if (!/<html[\s>]/i.test(motion.source) || !/<\/html>/i.test(motion.source))
    throw new Error("Supply a complete HTML document for the inline graphic.");
  await fs.writeFile(entry, motion.source, { flag: "wx" });
  try {
    const copy = await loadSourcePackage({entry, projectRoot:root, destination:temp, duration:motion.duration,
      roots:[{id:"inline", name:"Inline graphic", path:root}]});
    const fields = copy.package!.variables;
    if (fields.some(v => v.default === undefined))
      throw new Error("Give each inline design control a neutral default before saving.");
    validateVariables(fields, motion.parameters);
    return {...copy, parameters:{...copy.parameters, ...motion.parameters}};
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error("Missing inline graphic dependency. Import the HTML with its local files.");
    throw e;
  }
}

// pinProjectImages keeps every past replacement for undo. Do not publish
// those project copies with the authored artwork, even after a manual reset.
function sourceDesign(motion: Motion, projectImages: Set<string>) {
  const pkg = motion.package!;
  const files = pkg.files.filter(f => {
    const image = /^materials\/([\w-]+)\.(png|jpe?g|webp|svg)$/i.exec(f.path);
    return !image || (!projectImages.has(image[1]) && !/^[a-f0-9-]{36}$/i.test(image[1]))
      || pkg.variables.some(v => v.type === "image" && v.default === f.path);
  });
  return {...motion, package:{...pkg, files}};
}

type Design = GraphicManifest & { tags: [Choice["kind"]]; description: string };

// The walkthrough path also binds cues. A free-form style offers choices to
// the editor instead. Both paths publish ordinary local collections.
export async function authorPack(store: ProjectStore, request: Parameters<typeof draftPack>[1] | { revision: number; spec: Kit; digest?: string; sceneId?: never }, save = false) {
  if (!request.spec || typeof request.spec !== "object" || !("components" in request.spec))
    return draftPack(store, request as Parameters<typeof draftPack>[1], save);
  const spec = request.spec;
  if (request.sceneId || Object.keys(spec).some(k => !["components","name","purpose","look","workflow","sounds","previousStyleId"].includes(k)))
    throw new Error("Use components for a style or sceneId and rules for a walkthrough. Keep the two requests separate.");
  const p = store.project, workspace = store.root, directory = store.directory;
  if (!p) throw new Error("Open the project containing the approved graphics.");
  const current = () => {
    if (store.root !== workspace || store.project?.id !== p.id || store.project.revision !== request.revision)
      throw new Error("Project changed. Review a fresh draft.");
  };
  current();
  const name = prose(spec.name, 100), look = prose(spec.look), workflow = prose(spec.workflow);
  const sounds = spec.sounds ?? [];
  if (!Array.isArray(spec.components) || !spec.components.length || spec.components.length > 99 ||
      !Array.isArray(sounds) || sounds.length > 50) throw new Error("Choose 1–99 components and up to 50 optional sounds.");
  const series = "style-" + hash(name.toLowerCase()).slice(0, 20);
  let previous: Awaited<ReturnType<typeof readLibraryStyle>> | undefined;
  let generation = 1;
  if (spec.previousStyleId !== undefined) {
    previous = await readLibraryStyle(workspace, spec.previousStyleId);
    const {item} = previous;
    const n = Number(item.version?.split(".")[2]) + 1;
    if (item.id !== 'private:' + series + '-v' + n + ':look' || item.kind !== 'style')
      throw new Error("Choose the previous private version of this style.");
    if (!previous.pack) throw new Error("The previous style has no reusable members.");
    generation = n + 1;
  }
  const purpose = spec.purpose === undefined ? previous?.item.description || undefined : prose(spec.purpose, 220);
  async function priorFile(name: string) {
    const file = previous?.files.find(f => f.path === name);
    if (!file) throw new Error("Missing previous style file: " + name);
    const data = await fs.readFile(file.source);
    if (hash(data) !== file.hash) throw new Error("Previous style changed. Review a fresh draft.");
    return data;
  }
  const id = series + "-v" + generation, version = "1.0." + (generation - 1);
  const parent = await confined(workspace, path.join(workspace, ".nami-editor"));
  const temp = await fs.mkdtemp(path.join(parent, ".namicut-draft-"));
  const folder = path.join(temp, "collection");
  const files: { path: string; data: Buffer }[] = [];
  let bytes = 0;
  function add(file: string, value: unknown) {
    const data = Buffer.isBuffer(value) ? value : Buffer.from(typeof value === "string" ? value : JSON.stringify(value, null, 2));
    if ((bytes += data.length) > archiveLimits.decoded || files.length >= archiveLimits.files || data.length > 64_000_000)
      throw new Error("Style exceeds the portable size limit. Use fewer or smaller files.");
    if (/\.(?:html|js|css|json|md|svg)$/i.test(file) && /file:\/\/|nami-(?:media|motion):|\/(?:Users|Volumes|home|private)\/|[a-z]:\\\\/i.test(data.toString()))
      throw new Error("Remove local references from " + file);
    files.push({ path: file, data });
  }
  try {
    const items = [{id:"look",kind:"style",manifest:"style.json",version},
      {id:"direction",kind:"instruction",manifest:"instruction.json",version}];
    const projectImages = new Set(p.assets.filter(a => a.kind === "image").map(a => a.id));
    const components = new Map<string,{design:Design; directory?:string; prior?:string}>();
    for (const c of spec.components) {
      const clip = p.clips.find(v => v.id === c?.clipId);
      const motion = p.motions.find(v => v.id === clip?.motionId);
      if (!motion || !["graphic","scene","transition"].includes(c.kind)) throw new Error("Choose a graphic, scene or transition clip.");
      if (clip?.bindings?.length || motion.media?.length) throw new Error("Remove footage and media bindings from the reusable graphic.");
      const title = prose(c.name,100), when = prose(c.when,240);
      if (components.has(title)) throw new Error("Give each component a unique name.");
      const prepared = motion.package ? sourceDesign(motion, projectImages) : await prepareInline(motion, temp);
      const pkg = prepared.package!;
      if (pkg.skipped?.length) throw new Error("Missing graphic dependency: " + pkg.skipped[0]);
      if (pkg.files.some(f => f.bytes > 64_000_000 || /\.(?:wav|mp3|m4a|aac|ogg|mkv|m4v)$/i.test(f.path)))
        throw new Error("Keep sounds separate and each graphic file under 64 MB.");
      const src = await saveGraphic({motion:prepared,projectRoot:motion.package ? directory : temp,parent:temp,values:"source"});
      const parameters = { ...src.manifest.parameters, ...graphicSettings(prepared) };
      components.set(title,{directory:src.directory, design:{...src.manifest, name:title, description:when, tags:[c.kind], parameters}});
    }
    // Match the reviewed name, never a timeline position. An omitted design can
    // live exclusively in the prior collection, including all of its artwork.
    const previousNames = new Set<string>();
    for (const member of previous?.pack?.members ?? []) {
      if (member.kind !== "graphic") continue;
      const file = "pack-items/" + member.path;
      const design: Design = JSON.parse((await priorFile(file)).toString());
      if (previousNames.has(design.name)) throw new Error("Ambiguous component name in previous style.");
      previousNames.add(design.name);
      if (!components.has(design.name)) components.set(design.name,{design,prior:path.posix.dirname(file)});
    }
    if (components.size > 99) throw new Error("A style can contain up to 99 components.");
    const choices = [];
    for (const [name,part] of components) {
      const key: string = "part-" + (choices.length+1);
      const manifest = {...part.design,id:key,version};
      let embeddedArt = false;
      for (const f of manifest.files) {
        const data = part.directory ? await fs.readFile(path.join(part.directory,f.path)) : await priorFile(part.prior+"/"+f.path);
        if (/\.(?:html|js|css|json|svg)$/i.test(f.path)) {
          const text = data.toString();
          if (/<(?:video|audio)\b|data:(?:video|audio)\//i.test(text)) throw new Error("Remove embedded footage or sound from " + f.path);
          if (/(?:\b(?:src|href|poster)\s*=\s*|\b(?:url|fetch|import)\(\s*|@import\s+)["']?(?:https?:)?\/\//i.test(text))
            throw new Error("Replace remote resources with local files in " + f.path);
          embeddedArt ||= /data:image\/|<svg\b/i.test(text);
        }
        add(key+"/"+f.path,data);
      }
      add(key+"/graphic.json",manifest);
      items.push({id:key,kind:"graphic",manifest:key+"/graphic.json",version});
      const controls = manifest.variables.filter(v=>Object.hasOwn(manifest.parameters,v.id)).map(({id,type,label})=>({id,type,label}));
      choices.push({id:key,name,kind:manifest.tags[0],when:manifest.description,defaults:manifest.parameters,
        controls,sourceOnly:!controls.length,embeddedArt,retained:!!part.prior,files:manifest.files.map(f=>f.path)});
    }
    const audio: {id:string;path:string;name:string;group:string;seconds:number}[] = [];
    const soundNames = new Set<string>();
    for (const [i,s] of sounds.entries()) {
      const asset = p.assets.find(a=>a.id===s?.assetId);
      if (!asset || asset.kind!=="audio" || asset.duration <= 0 || asset.duration >= 600_000_000 || !/\.(mp3|wav|m4a)$/i.test(asset.path))
        throw new Error("Choose a project sound (MP3, WAV or M4A under 10 minutes).");
      const src = await store.assetPath(asset.id);
      if ((await fs.stat(src)).size > 64_000_000) throw new Error("Choose a smaller audio file.");
      const key="sound-"+(i+1), file=key+path.extname(asset.path);
      add(file,await fs.readFile(src));
      const name = prose(s.name,100);
      if (soundNames.has(name)) throw new Error("Give each sound a unique name.");
      soundNames.add(name);
      audio.push({id:key,path:file,name,group:prose(s.when,160),seconds:asset.duration/1e6});
    }
    const retainedSounds: string[] = [];
    for (const [i,s] of (previous?.sounds ?? []).entries()) {
      const old = previous!.parts.sounds.library.files[i];
      const name = prose(old.name,100);
      if (soundNames.has(name)) continue;
      if (!s.seconds || retainedSounds.includes(name)) throw new Error("Check sound names and lengths in the previous style.");
      const key = "sound-"+(audio.length+1), file = key+path.extname(s.path);
      add(file,await priorFile(s.path));
      retainedSounds.push(name);
      audio.push({id:key,path:file,name,group:prose(old.group,160),seconds:s.seconds});
    }
    if (audio.length > 50) throw new Error("A style can contain up to 50 sounds.");
    add("collection.json",{schema:"namicut.collection/1",id,version,name:name+" · "+version,items});
    add("style.json",{schema:"namicut.style/1",id:"look",version,name,guide:"STYLE.md",description:purpose,
      instructions:["direction"],entryInstruction:"direction",graphics:choices.map(c=>c.id),
      ...(audio.length ? {sounds:"sounds.json",materials:audio.map(a=>({role:"audio",path:a.path}))} : {})});
    add("STYLE.md",look);
    if (audio.length) add("sounds.json",{library:{files:audio}});
    add("instruction.json",{schema:"namicut.instruction/1",id:"direction",version,name:name+" editing",
      description:"Choose components by purpose and replace the example content.",entry:"SKILL.md"});
    add("SKILL.md",workflow);
    if (files.length > 1000) throw new Error("Too many files for a project copy. Choose fewer components.");
    const digest = hash(encodeCommunityArchive(files));
    const review = hash(JSON.stringify([p.id,request.revision,digest]));
    const info = {id:"private:"+id+":look",name,version,purpose,look,workflow,choices,audio,retainedSounds,bytes,digest,review,
      scope:"Includes source text, embedded artwork and listed files. Review private material and source-only designs before saving. Personal rules stay on their original version. No timeline changes."};
    current();
    if (!save) return {...info,saved:false};
    if (review !== request.digest) throw new Error("Draft changed. Show a fresh draft before saving.");
    for (const f of files) {
      const target = path.join(folder,f.path);
      await fs.mkdir(path.dirname(target),{recursive:true});
      await fs.writeFile(target,f.data,{flag:"wx"});
    }
    const target = path.join(await privatePackDirectory(workspace,true),id);
    if (await fs.lstat(target).then(()=>true,e=>{if(e.code!=="ENOENT")throw e;return false;}))
      throw new Error("This version already exists. Supply previousStyleId to create the next version.");
    current();
    checkOperation();
    await moveFile(folder,target);
    return {...info,saved:true};
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
}
