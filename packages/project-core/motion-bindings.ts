import { timelineTranscript, seconds, type Project, type Clip, type Motion } from "./index";
export type MotionBinding = { variable:string; kind:"word"|"transcript"; instanceId?:string; wordId?:string; offset?:number; index?:number };
/** Recomputed on project edits, never on playback ticks. Occurrence identity survives splits but not duplication. */
export function resolveMotion(p:Project,c:Clip):{motion?:Motion;issues:string[]} {
  const source=p.motions.find(m=>m.id===c.motionId);if(!source)return {issues:[]};
  const issues:string[]=[], m=bindFootage(p,source,issues);
  if(!c.bindings?.length)return {motion:m,issues};
  const parameters={...m.parameters},words=timelineTranscript(p);
  const sourceTime=(t:number)=>seconds(c.in+Math.round((t-c.start)*(c.speed ?? 1)));
  for(const b of c.bindings){
    const candidates=words.filter(w=>!b.instanceId || w.instanceId===b.instanceId);
    if(b.kind==="transcript"){
      parameters[b.variable]=JSON.stringify(candidates.filter(w=>w.start<c.start+c.duration&&w.end>c.start).map(w=>({text:w.text,start:sourceTime(Math.max(w.start,c.start)),end:sourceTime(Math.min(w.end,c.start+c.duration))})));
    }else{
      const hits=candidates.filter(w=>w.id===b.wordId);
      // A cut may divide one word across two adjacent fragments of the same occurrence.
      const instances=new Set(hits.map(w=>w.instanceId || w.clipId));
      if(!hits.length || instances.size!==1){issues.push(`${b.variable}: spoken target ${hits.length?"is ambiguous":"was removed"}`);continue;}
      const value=sourceTime(Math.min(...hits.map(w=>w.start))+(b.offset || 0));
      if(b.index!==undefined){const values=String(parameters[b.variable]).split(",");while(values.length<=b.index)values.push("0");values[b.index]=String(value);parameters[b.variable]=values.join(",");}
      else parameters[b.variable]=value;
    }
  }
  return {motion:{...m,parameters},issues};
}

/** A reference is local to a graphic. The document gets neither file paths nor general asset access. */
const referencePattern = /<video\b[^>]*?\sdata-nami-clip\s*=\s*["']([\w-]+)["']/gi;
export function footageOf(p: Project, m: Motion) {
  const byId = new Map<string, { id: string; assetId: string; url: string; start: number; duration: number; speed: number }>();
  for (const match of m.source.matchAll(referencePattern)) {
    const id = match[1], c = p.clips.find(v => v.id === id);
    if (!c?.assetId || c.sourceStream === "audio" || !p.assets.some(a => a.id === c.assetId && a.kind === "video")) continue;
    if (!/^[\w-]+$/.test(m.id)) continue;
    byId.set(id, { id, assetId: c.assetId, url: `nami-motion://asset/live-${m.id}/${id}`,
      start: seconds(c.in), duration: seconds(c.duration), speed: c.speed ?? 1 });
  }
  return [...byId.values()];
}

/** Runtime only. Never persist or trust a list supplied in project JSON. */
export const FOOTAGE = Symbol("resolved footage");
export type ResolvedGraphic = Motion & { [FOOTAGE]?: ReturnType<typeof footageOf> };
export function graphicFootage(m: ResolvedGraphic) { return m[FOOTAGE] ?? []; }

function bindFootage(p: Project, source: Motion, issues: string[]): ResolvedGraphic {
  if (!source.source.includes("data-nami-clip")) return source;
  const refs = footageOf(p, source);
  for (const match of source.source.matchAll(referencePattern))
    if (!refs.some(ref => ref.id === match[1])) issues.push("Video clip unavailable: " + match[1]);
  // The preview player keys an instance by its source. A trim or replacement reloads just the affected graphics.
  const identity = encodeURIComponent(JSON.stringify(refs));
  return { ...source, source: source.source + "<!--footage " + identity + "-->", [FOOTAGE]: refs };
}
