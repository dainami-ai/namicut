import { packDirectory, packInstruction } from "./style-pack";
import type { Project } from "../project-core";
import type { GuidancePin } from "../project-core/library-context";
import type { LibraryRoot } from "./catalogue";
import { pinGuidance, readPinnedStyle } from "./library-items";
import { readLibraryInstruction, requirementResults } from "./instruction-source";
export { readLibraryInstruction, requirementResults, type RequirementResult } from "./instruction-source";
export async function pinLibraryInstruction(workspace:string,id:string,projectRoot:string,expectedDigest?:string,builtin?:LibraryRoot) {
  const instruction=await readLibraryInstruction(workspace,id,builtin);
  if(expectedDigest&&instruction.digest!==expectedDigest)throw new Error("Instructions changed since preview. Refresh and review them before selecting.");
  return pinGuidance(instruction,projectRoot);
}
export async function readProjectContext(project:Project,projectRoot:string,verifyPack=false) {
  const read=async(pin:GuidancePin)=>{
    const result=await readPinnedStyle(projectRoot,pin,verifyPack);
    return {...result,requirements:requirementResults(pin.requirements||[],result.files)};
  };
  const style=project.library?.style?await read(project.library.style):undefined;
  const instructions=await Promise.all((project.library?.instructions||[]).map(read));
  const pin = project.library?.style;
  const pack = pin?.pack && { ...packDirectory(pin.pack), direction: await packInstruction(projectRoot, pin, pin.pack.entry),
    use: "Read only relevant members with editor_library_get {projectId,id}. Use the project-relative files returned there. Project overrides take precedence." };
  const selected=[...(style?[style]:[]),...instructions];
  return {projectId:project.id,revision:project.revision,style,instructions,...(pack ? {pack} : {}),
    materials:selected.flatMap(v=>v.files.filter(f=>!["guide","manifest"].includes(f.role)).map(f=>({...f,path:`${v.pin.path}/${f.path}`,owner:v.pin.ref}))),
    requirements:selected.flatMap(v=>v.requirements.map(r=>({...r,owner:v.pin.ref}))),
  };
}

// Project and renderer keep the full pin. Agents receive one material list and
// can reuse an unchanged guide across phases without losing current overrides.
export function agentContext(context: Awaited<ReturnType<typeof readProjectContext>>, knownPackDigest?: string, phase?: string) {
  const { style, pack, ...current } = context;
  if (!style) return context;
  // The pack digest only identifies the source files. Personal choices can differ even on a cache hit.
  const lessons = style.pin.lessons?.filter(r => !phase || phase === "review" || r.phase === phase);
  if (!pack) return lessons ? { ...context, style: { ...style, pin: { ...style.pin, lessons } } } : context;
  const { ref, name, path, graphicDefaults, provenance } = style.pin;
  const pin = { ref, name, path, graphicDefaults, provenance, ...(lessons?.length ? { lessons } : {}) };
  const unchanged = knownPackDigest === ref.digest;
  return {
    ...current,
    style: unchanged ? { pin } : { pin, text: style.text, parts: style.parts, sounds: style.sounds, pictures: style.pictures },
    pack: unchanged ? { entry: pack.entry, unchanged: true } : pack,
    materials: current.materials.filter(f => !unchanged || f.owner.digest !== ref.digest),
  };
}
