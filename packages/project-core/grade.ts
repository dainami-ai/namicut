import { portraitShader } from "./picture";
import { gradeCode, type Curves } from "./colour-tables";
import type { Project } from "./index";
import { customParams } from "./custom-effect";

// Store the generated shader on each instance so it stays editable and portable to older editors.
export const gradeShader = `uniform float exposure; // @param -3..3 = 0
uniform float temperature; // @param -1..1 = 0
uniform float tint; // @param -1..1 = 0
uniform float shadows; // @param -1..1 = 0
uniform float highlights; // @param -1..1 = 0
uniform float blackPoint; // @param -0.25..0.25 = 0
uniform float whitePoint; // @param 0.5..1.5 = 1
uniform float strength; // @param 0..1 = 1
vec4 effect(vec2 uv) {
  vec4 p = texture(image, uv);
  vec3 gain = exp2(vec3(temperature, -tint, -temperature) + exposure);
  vec3 c = (p.rgb * gain - blackPoint) / (whitePoint - blackPoint);
  float y = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
  c += 0.25 * mix(shadows, highlights, smoothstep(0.2, 0.8, y)) * (4.0*y*(1.0-y));
  return vec4(mix(p.rgb, clamp(c, 0.0, 1.0), strength), p.a);
}`;

export const matchedGradeShader = gradeShader + "\n// Shot match v1";

export type Grade = { id: string; version: 1; direction?:string; portrait?:boolean; curves?: Curves; cube?:string; name: string; params: Record<string, number> };
export type GradeCommand =
  | { type: "gradeSave"; direction?:string; portrait?:true; name: string; curves?: Curves; cube?:string; params?: Grade["params"]; clipId?: string }
  | { type: "gradeApply"; gradeId: string; clipIds: string[]; strength?: number }
  | { type: "gradeRemove"; gradeId: string; clipIds: string[] };

function parameters(input: unknown, portrait=false) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("Supply grade parameters");
  const sliders = customParams(portrait?portraitShader:gradeShader);
  const params: Grade["params"] = {};
  for (const [key,value] of Object.entries(input)) {
    if (key === "contrast" || (!portrait && key === "saturation"))
      throw Error("Use a colour effect for contrast and saturation, or save RGB curves with gradeSave");
    const slider = sliders.find(s => s.name === key);
    if (!slider || !Number.isFinite(value) || value < slider.min || value > slider.max)
      throw Error(slider ? key + " must be " + slider.min + ".." + slider.max : "Unknown grade slider: " + key);
    params[key] = value;
  }
  return params;
}

function direction(text:unknown){
  if(text===undefined)return;
  if(typeof text!=="string"||!text.trim()||text.length>2000)throw Error("Describe the creative direction in 1–2000 characters");
  return text.trim();
}

// Only declarative, validated fields travel. Never copy clips, scripts or paths.
export function copyGrade(source:Project,cmd:{sourceRevision:number;gradeId:string;name?:string}):GradeCommand{
  if(source.revision!==cmd.sourceRevision)throw Error("Read the updated source grades first");
  const g=source.grades?.find(g=>g.id===cmd.gradeId);
  if(!g)throw Error("Saved grade not found");
  validateGrades([g]);
  return {type:"gradeSave",name:cmd.name??g.name,direction:g.direction,params:structuredClone(g.params),
    curves:structuredClone(g.curves),cube:g.cube,...(g.portrait?{portrait:true}:{})};
}

export function validateGrades(grades?: Grade[]) {
  if (grades === undefined) return;
  if (!Array.isArray(grades) || new Set(grades.map(g => g?.id)).size !== grades.length) throw Error("Invalid grades");
  for (const g of grades) {
    if (!g || g.version !== 1 || typeof g.id !== "string" || !g.id || typeof g.name !== "string" || !g.name.trim() || g.name.length > 80)
      throw Error("Invalid primary grade");
    if(g.portrait!==undefined && (g.portrait!==true || g.cube!==undefined || g.curves!==undefined)) throw Error("Invalid portrait grade");
    direction(g.direction);
    parameters(g.params,g.portrait);
    gradeCode(gradeShader, g.curves, g.cube);
  }
}

export function editGrade(p: Project, cmd: GradeCommand, uid: () => string) {
  if (cmd.type === "gradeSave") {
    if (typeof cmd.name !== "string" || !cmd.name.trim() || cmd.name.length > 80) throw Error("Name the grade (1–80 characters)");
    if (p.grades?.some(g => g.name === cmd.name.trim())) throw Error("Grade name already exists");
    const extra = cmd.curves!==undefined || cmd.cube!==undefined;
    if (extra && cmd.clipId!==undefined) throw Error("Choose either a source clip or a new curve or LUT");
    const note=direction(cmd.direction);
    if(cmd.portrait!==undefined&&(cmd.portrait!==true||extra||cmd.clipId!==undefined))throw Error("Invalid portrait grade");
    let portrait=!!cmd.portrait;
    let values: unknown = extra||note&&cmd.clipId===undefined ? cmd.params ?? {} : cmd.params;
    if (cmd.clipId !== undefined) {
      const matching = p.clips.find(c => c.id === cmd.clipId)?.effects?.filter(e => e.code === gradeShader || e.code === matchedGradeShader || e.code === portraitShader);
      if (values !== undefined || matching?.length !== 1 || matching[0].keys?.length)
        throw Error("Choose one static primary grade or provide explicit parameters");
      portrait = matching[0].code === portraitShader;
      values = matching[0].params;
    }
    (p.grades ??= []).push({ id: uid(), version: 1, name: cmd.name.trim(), ...(note?{direction:note}:{}), ...(extra ? {curves:structuredClone(cmd.curves),cube:cmd.cube} : {}), ...(portrait?{portrait}:{}), params: parameters(values,portrait) });
    return;
  }
  const grade = p.grades?.find(g => g.id === cmd.gradeId && g.version === 1);
  if (!grade) throw Error("Unknown grade");
  if (!Array.isArray(cmd.clipIds) || !cmd.clipIds.length) throw Error("Select picture clips");
  for (const id of new Set(cmd.clipIds)) {
    const c = p.clips.find(v => v.id === id);
    const a = p.assets.find(v => v.id === c?.assetId);
    if (!c || !a || a.kind === "audio" || c.sourceStream === "audio") throw Error("Grades need picture clips");
    if (cmd.type === "gradeApply" && a.hdr) throw Error("Primary grades currently support SDR footage only");
    const current = c.effects?.find(e => e.gradeId === grade.id);
    if (cmd.type === "gradeRemove") {
      if (current) c.effects = c.effects!.filter(e => e !== current);
      if (!c.effects?.length) delete c.effects;
    } else if (current) {
      if (cmd.strength !== undefined) current.params.strength = parameters({strength:cmd.strength}).strength;
    } else {
      const params = parameters(grade.params,grade.portrait);
      if (cmd.strength !== undefined) params.strength = parameters({strength:cmd.strength}).strength;
      (c.effects ??= []).push({id: uid(), gradeId: grade.id, type:"custom", code:grade.portrait?portraitShader:gradeCode(gradeShader,grade.curves,grade.cube),
        from:0, to:Math.max(a.duration, c.in + Math.round(c.duration * (c.speed ?? 1))), params});
    }
  }
}
