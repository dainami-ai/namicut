import { timelineTranscript, seconds, type Project, type Clip, type Motion } from "./index";
export type MotionBinding = { variable:string; kind:"word"|"transcript"; instanceId?:string; wordId?:string; offset?:number; index?:number };
/** Recomputed on project edits, never on playback ticks. Occurrence identity survives splits but not duplication. */
export function resolveMotion(p:Project,c:Clip):{motion?:Motion;issues:string[]} {
  const m=p.motions.find(m=>m.id===c.motionId);if(!m)return {issues:[]};
  if(!c.bindings?.length)return {motion:m,issues:[]};
  const parameters={...m.parameters},issues:string[]=[],words=timelineTranscript(p);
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
