import type { BatchableCommand, Command, Project } from "./index";
import { problem } from "./edit-problem";

const styles={
  flash:"vec3(1.,.96,.88)",
  dip:"vec3(0.)",
  push:"texture(image, (uv-.5)/(1.+.45*mixAmount)+.5)",
};
/** Both sides use their own source times. No hidden handles or borrowed sound. */
export function cutTransition(p:Project,leftId:string,rightId:string,style:keyof typeof styles,duration:number):Command {
  const left=p.clips.find(v=>v.id===leftId),right=p.clips.find(v=>v.id===rightId);
  if(left&&right&&left.trackId!==right.trackId)
    problem("These clips are on different lanes. Use layerBlend {clipId,edge} on the upper clip, or a layout glide between camera and screen");
  if(!left||!right||left.start+left.duration!==right.start||
      [left,right].some(c=>c.sourceStream==="audio"||!p.assets.some(a=>a.id===c.assetId&&a.kind==="video"&&!a.hdr)))
    problem("Choose two adjacent SDR shots in order on one lane");
  if(!Object.hasOwn(styles,style)||!Number.isSafeInteger(duration)||duration<2e6/p.canvas.fps||
    duration>2*Math.min(left.duration,right.duration)) problem("Choose flash, dip or push with at least two frames across the cut");
  const commands:BatchableCommand[]=[];
  for(const c of [left,right]){
    const outgoing=c===left;
    const rate=c.speed??1, length=Math.round(duration*.5*rate);
    const from=outgoing?c.in+Math.round(c.duration*rate)-length:c.in,to=from+length;
    // A push animates texture coordinates. Mixing with the unscaled image doubles text and edges.
    const body=style==="push" ? `return ${styles.push};` :
      `vec4 p=texture(image,uv);return vec4(mix(p.rgb,${styles[style]},mixAmount),p.a);`;
    const code=`// Cut transition ${outgoing?"out":"in"}
uniform float mixAmount; // @param 0..1 = 0
vec4 effect(vec2 uv){${body}}`;
    const keys=[{at:from,ease:"smooth" as const,params:{mixAmount:outgoing?0:1}},{at:to,params:{mixAmount:outgoing?1:0}}];
    const prior=c.effects?.find(e=>e.code?.startsWith("// Cut transition "+(outgoing?"out":"in")+"\n") && (outgoing?e.to===to:e.from===from));
    if(prior){
      if(p.clips.some(v=>v!==c&&v.effects?.some(e=>e.id===prior.id))) problem("Transition is shared with a split clip");
      commands.push({type:"effectUpdate",id:prior.id,value:{from,to,code,keys}});
    } else commands.push({type:"effectAdd",clipId:c.id,effect:{type:"custom",from,to,code,keys,params:{}}});
  }
  return {type:"batch",commands};
}
