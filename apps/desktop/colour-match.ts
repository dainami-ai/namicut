import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Command, BatchableCommand } from "../../packages/project-core";
import { matchedGradeShader as code } from "../../packages/project-core/grade";
import { binary, type ProjectStore } from "../../packages/project-core/store";

const capture = promisify(execFile);

// Upper midtones and diffuse whites are more stable than a global mean across modest reframes.
export function signature(rgb: Uint8Array) {
  const channels: number[][] = [[],[],[]];
  for (let i=0; i+2<rgb.length; i+=3) {
    const y = .213*rgb[i]+.715*rgb[i+1]+.072*rgb[i+2];
    if (y<18 || y>241) continue;
    for (let j=0;j<3;j++) channels[j].push(rgb[i+j]);
  }
  if (!rgb.length || channels[0].length < rgb.length/30) throw Error("Too few usable midtones to match this shot");
  return channels.map(values => {
    values.sort((a,b)=>a-b);
    const at = (p:number) => values[Math.floor(p*values.length)];
    return Math.max(1,.25*at(.5)+.4*at(.75)+.35*at(.92));
  });
}

export function correction(reference:number[], target:number[], strength:number) {
  const [r,g,b] = target.map((v,i)=>Math.max(-.5,Math.min(.5, Math.log2(reference[i]/v))));
  const exposure = (r+b)/2;
  return {exposure,temperature:(r-b)/2,tint:exposure-g,strength};
}

export async function matchShots(store: ProjectStore, revision: number,
    {referenceClipId,clipIds,strength=1}:{referenceClipId:string;clipIds:string[];strength?:number}): Promise<Command> {
  const p = store.project;
  if (!p || p.revision !== revision) throw Error("Refresh before matching shots");
  if (!Array.isArray(clipIds) || !clipIds.length || clipIds.length>12 || clipIds.includes(referenceClipId) ||
      !Number.isFinite(strength) || strength<0 || strength>1)
    throw Error("Choose 1–12 targets excluding the reference and strength 0–1");
  const commands: BatchableCommand[] = [];
  let reference: number[] | undefined;
  for (const id of new Set([referenceClipId,...clipIds])) {
    const c = p.clips.find(v=>v.id===id);
    const a = p.assets.find(v=>v.id===c?.assetId);
    if (!c || !a || a.kind!=="video" || a.hdr || c.sourceStream==="audio")
      throw Error("Shot matching requires SDR video clips");
    const prior = c.effects?.find(e=>e.code===code);
    if (c.effects?.some(e=>e.type==="colour" || (e.type==="custom" && (e!==prior || e.keys?.length || e.masks?.length || id===referenceClipId))))
      throw Error("Use ungraded shots for automatic matching");
    const file = await store.assetPath(a.id);
    const frames: Buffer[] = [];
    for (const fraction of [.2,.5,.8]) {
      if (store.project?.id !== p.id || store.project.revision !== revision) throw Error("Project changed during matching");
      const time = (c.in + c.duration*(c.speed??1)*fraction)/1e6;
      const {stdout} = await capture(binary("ffmpeg"),["-v","error","-nostdin","-threads","2","-filter_threads","1",
        "-ss",String(time),"-i",file,"-map","0:v:0","-frames:v","1","-vf","scale=80:48:flags=area",
        "-pix_fmt","rgb24","-threads","1","-f","rawvideo","pipe:1"],{encoding:"buffer",timeout:15000,maxBuffer:65536});
      if (stdout.length===80*48*3) frames.push(stdout);
    }
    if (!frames.length) throw Error("Cannot sample this shot");
    const measured = signature(Buffer.concat(frames));
    if (!reference) { reference=measured; continue; }
    const params = correction(reference,measured,strength);
    if (prior) {
      if (p.clips.some(other=>other!==c && other.effects?.some(e=>e.id===prior.id)))
        throw Error("This correction is shared with a split clip. Remove it before matching again.");
      commands.push({type:"effectUpdate",id:prior.id,value:{params}});
    } else commands.push({type:"effectAdd",clipId:id,effect:{type:"custom",code,params,from:0,to:a.duration}});
  }
  if (store.project?.id !== p.id || store.project.revision !== revision) throw Error("Project changed during matching");
  return {type:"batch",commands};
}
