import type { Clip } from "./index";
export function punchScale(clip:Clip,time:number):number {
  const p=clip.punch;if(!p)return 1;
  const source=clip.in+(time-clip.start)*(clip.speed ?? 1);
  const progress=(at:number)=>{const t=Math.max(0,Math.min(1,(source-at)/p.duration));return p.easing==="linear"?t:1-Math.pow(1-t,3);};
  return 1+(p.scale-1)*progress(p.at)*(p.returnAt===undefined?1:1-progress(p.returnAt));
}
