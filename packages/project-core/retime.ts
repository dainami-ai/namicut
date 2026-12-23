import type { Clip, Project } from "./index";

export type Ramp = {type:"speedRamp"; id:string; rates:number[]; steps?:number};
/** Approximate a smooth rate curve with ordinary editable constant-rate pieces.
 * Knots are equally spaced over source time. Each slice consumes an exact source
 * interval. The existing source map then handles seeking, captions and export. */
export function retime(p:Project, group:Clip[], request:Ramp, uid:()=>string, lineage:Map<string,string[]>) {
  const {rates,steps=8}=request;
  if (!Array.isArray(rates) || rates.length<2 || rates.length>9 ||
      !rates.every(n=>Number.isFinite(n) && n>=.25 && n<=4) ||
      !Number.isInteger(steps) || steps<rates.length || steps>24)
    throw Error("Use 2–9 rates from 0.25 to 4 and at least as many steps, up to 24");
  const base=group[0];
  if(!base || group.some(c=>!c.assetId || c.motionId || c.adjust || c.start!==base.start ||
      c.duration!==base.duration || (c.speed??1)!==(base.speed??1) || c.transition || c.fadeIn || c.fadeOut))
    throw Error("Use aligned media with equal timing. Apply fades and transitions after the ramp.");
  const length=Math.round(base.duration*(base.speed??1));
  let start=base.start;
  const links=Array.from({length:steps},(_,i)=>i===0 ? base.linkId : base.linkId ? uid() : null);
  const plan=links.map((linkId,i)=>{
    const x=i*(rates.length-1)/(steps-1), k=Math.min(Math.floor(x),rates.length-2), t=x-k;
    const rate=rates[k]+(rates[k+1]-rates[k])*t*t*(3-2*t);
    const offset=Math.round(length*i/steps), span=Math.round(length*(i+1)/steps)-offset;
    const duration=Math.max(Math.ceil(span/4),Math.round(span/rate));
    if(duration<1e6/p.canvas.fps || !span) throw Error("Each speed step needs a full output frame. Use fewer steps.");
    const part={start,duration,offset,speed:span/duration,linkId};
    start+=duration;
    return part;
  });
  for(const c of group) {
    if(p.clips.some(other=>!group.includes(other) && other.trackId===c.trackId &&
      other.start<start && other.start+other.duration>base.start))
      throw Error("Speed ramp would overlap another clip. Leave space first.");
    const parts=plan.map(({offset,...part},i)=>({...structuredClone(c),...part,id:i?uid():c.id,in:c.in+offset}));
    Object.assign(c,parts[0]);
    p.clips.push(...parts.slice(1));
    lineage.set(c.id,parts.map(piece=>piece.id));
  }
}
