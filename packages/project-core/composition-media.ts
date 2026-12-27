import { soundClips } from "./sound";
import {seconds} from "./index";
import type {ResolvedAudioClip} from "./audio-envelope";
import type { Project, Asset, Clip } from "./index";
/** Resolve embedded sound into the same timeline/tempo/mixing contract as ordinary audio.
 * Iframes stay silent; trimming a motion clip never double-applies its media offset.
 */
export function compositionAudio(p:Project): {assets:Asset[];clips:ResolvedAudioClip[]} {
  const assets:Asset[]=[],clips:ResolvedAudioClip[]=[];
  for(const c of p.clips){
    const m=p.motions.find(m=>m.id===c.motionId);if(!m?.package || c.muted)continue;
    const rate=c.speed ?? 1, end=c.in+c.duration*rate;
    for(const media of m.media || []){
      if(!media.hasAudio || media.volume<=0)continue;
      const from=Math.max(c.in,media.start),to=Math.min(end,media.start+media.duration);
      if(to<=from)continue;
      const id=`motion:${c.id}:${media.id}`;
      assets.push({id,name:media.id,path:`motion-sources/${m.package.id}/${media.path}`,kind:"audio",hasAudio:true,duration:media.in+Math.round(media.duration*media.rate)});
      clips.push({...c,id,motionId:undefined,assetId:id,start:c.start+Math.round((from-c.in)/rate),in:media.in+Math.round((from-media.start)*media.rate),duration:Math.max(1,Math.round((to-from)/rate)),speed:rate*media.rate,volume:c.volume*media.volume,fadeIn:undefined,fadeOut:undefined,gainEnvelopes:[
        {offset:seconds(from-media.start+(media.fadeOffset||0))/rate,duration:seconds(media.fadeDuration??media.duration)/rate,fadeIn:seconds(media.fadeIn || 0)/rate,fadeOut:seconds(media.fadeOut || 0)/rate},
        {offset:seconds(from-c.in)/rate,duration:seconds(c.duration),fadeIn:seconds(c.fadeIn || 0),fadeOut:seconds(c.fadeOut || 0)},
      ]});
    }
  }
  return {assets,clips};
}
export function withCompositionAudio(p:Project):Project {
  const media=compositionAudio(p);
  const clips = soundClips(p);
  if (!media.clips.length) return clips === p.clips ? p : { ...p, clips };
  return { ...p, assets: [...p.assets, ...media.assets], clips: [...clips, ...media.clips] };
}
