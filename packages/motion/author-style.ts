import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { confined, type ProjectStore } from "../project-core/store";
import { privatePackDirectory, resolveLibraryItem } from "./catalogue";
import { archiveLimits, encodeCommunityArchive } from "./community";
import { graphicSettings } from "../project-core/graphic-matches";
import { saveGraphic } from "./portable-graphic";
import { draftPack, prose } from "./private-pack";

type Choice = { clipId: string; name: string; when: string; kind: "graphic" | "scene" | "transition" };
type Kit = { name: string; purpose?: string; look: string; workflow: string; components: Choice[];
  sounds?: { assetId: string; name: string; when: string }[]; previousStyleId?: string };

const hash = (v: Buffer | string) => createHash("sha256").update(v).digest("hex");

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
  const purpose = spec.purpose === undefined ? undefined : prose(spec.purpose, 220);
  const sounds = spec.sounds ?? [];
  if (!Array.isArray(spec.components) || !spec.components.length || spec.components.length > 99 ||
      !Array.isArray(sounds) || sounds.length > 50) throw new Error("Choose 1–99 components and up to 50 optional sounds.");
  const series = "style-" + hash(name.toLowerCase()).slice(0, 20);
  let generation = 1;
  if (spec.previousStyleId !== undefined) {
    const item = (await resolveLibraryItem(workspace, spec.previousStyleId)).item;
    const n = Number(item.version?.split(".")[2]) + 1;
    if (item.id !== 'private:' + series + '-v' + n + ':look' || item.kind !== 'style')
      throw new Error("Choose the previous private version of this style.");
    generation = n + 1;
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
    if (/\.(?:html|js|css|json|md)$/i.test(file) && /file:\/\/|nami-(?:media|motion):|\/(?:Users|Volumes|home|private)\/|[a-z]:\\\\/i.test(data.toString()))
      throw new Error("Remove local references from " + file);
    files.push({ path: file, data });
  }
  try {
    const items = [{id:"look",kind:"style",manifest:"style.json",version},
      {id:"direction",kind:"instruction",manifest:"instruction.json",version}];
    const choices = [];
    for (const [i,c] of spec.components.entries()) {
      const clip = p.clips.find(v => v.id === c?.clipId);
      const motion = p.motions.find(v => v.id === clip?.motionId);
      if (!motion?.package || clip?.bindings?.length || motion.media?.length || motion.package.skipped?.length ||
          !["graphic","scene","transition"].includes(c.kind)) throw new Error("Choose a complete editable graphic without footage.");
      const key = "part-" + (i+1), title = prose(c.name,100), when = prose(c.when,240);
      if (motion.package.files.some(f => f.bytes > 64_000_000 || /\.(?:wav|mp3|m4a|aac|ogg|mkv|m4v)$/i.test(f.path)))
        throw new Error("Keep sounds separate and each graphic file under 64 MB.");
      const src = await saveGraphic({motion,projectRoot:directory,parent:temp,values:"source"});
      // Preserve presentation controls while leaving replacement copy at
      // authored defaults. Never infer design values from arbitrary data.
      const parameters = { ...src.manifest.parameters, ...graphicSettings(motion) };
      const manifest = { ...src.manifest, id:key, version, name:title, description:when, tags:[c.kind], parameters };
      for (const f of manifest.files) add(key+"/"+f.path, await fs.readFile(path.join(src.directory,f.path)));
      add(key+"/graphic.json",manifest);
      items.push({id:key,kind:"graphic",manifest:key+"/graphic.json",version});
      choices.push({id:key,name:title,kind:c.kind,when,defaults:manifest.parameters,files:manifest.files.map(f=>f.path)});
    }
    const audio = [];
    for (const [i,s] of sounds.entries()) {
      const asset = p.assets.find(a=>a.id===s?.assetId);
      if (!asset || asset.kind!=="audio" || asset.duration <= 0 || asset.duration >= 600_000_000 || !/\.(mp3|wav|m4a)$/i.test(asset.path))
        throw new Error("Choose a project sound (MP3, WAV or M4A under 10 minutes).");
      const src = await store.assetPath(asset.id);
      if ((await fs.stat(src)).size > 64_000_000) throw new Error("Choose a smaller audio file.");
      const key="sound-"+(i+1), file=key+path.extname(asset.path);
      add(file,await fs.readFile(src));
      audio.push({id:key,path:file,name:prose(s.name,100),group:prose(s.when,160),seconds:asset.duration/1e6});
    }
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
    const info = {id:"private:"+id+":look",name,version,purpose,look,workflow,choices,audio,bytes,digest,review,
      scope:"Full source templates and listed dependencies. Personal rules stay on their original version. No timeline changes."};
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
    await fs.rename(folder,target);
    return {...info,saved:true};
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
}
