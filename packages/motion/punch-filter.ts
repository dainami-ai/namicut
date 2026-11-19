import { seconds, type Clip } from "../project-core/index";
/** Same source-time curve as punchScale; placed inside the fitted picture before its frame/mask. */
export function punchFilter(clip:Clip,width:number,height:number,elapsed:number):string {
  const p=clip.punch;if(!p)return "";
  const time=`(${seconds(clip.in)}+(t+${elapsed})*${clip.speed ?? 1})`;
  const progress=(at:number)=>{const t=`clip((${time}-${seconds(at)})/${seconds(p.duration)},0,1)`;return p.easing==="linear"?t:`(1-pow(1-${t},3))`;};
  const scale=`(1+${p.scale-1}*${progress(p.at)}${p.returnAt===undefined?"":`*(1-${progress(p.returnAt)})`})`;
  return `,scale=w='ceil(${width}*${scale})':h='ceil(${height}*${scale})':eval=frame,crop=${width}:${height}:x='(iw-${width})*${p.originX}':y='(ih-${height})*${p.originY}'`;
}
