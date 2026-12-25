import {promisify} from "node:util";
import {execFile} from "node:child_process";
import {binary,type ProjectStore} from "../../packages/project-core/store";
import {type Project} from "../../packages/project-core";
import {alphaInputOptions} from "../../packages/motion/alpha-input";
import {matteQuality} from "../../packages/project-core/cutout";
import {paramAt} from "../../packages/project-core/effects";
import {inside,endOf,type WindowUs} from "../../packages/project-core/quality";
import {trackCentres} from "./track-mask";

const run=promisify(execFile);

// Limit expensive source checks to one explicitly selected shot.
export async function detail(store:ProjectStore,p:Project,id:string,w:WindowUs){
  const c=p.clips.find(v=>v.id===id && inside(v,w));
  if(!c||!c.assetId)throw Error("Select a source clip overlapping this window");
  const start=Math.max(w.start,c.start),end=Math.min(w.end,endOf(c)),rate=c.speed??1;
  const from=c.in+Math.round((start-c.start)*rate),to=c.in+Math.round((end-c.start)*rate);
  if(to-from>12000000 || to-from<250000)throw Error("Review 0.25–12 seconds of source media at a time");
  const at=(us:number)=>start+Math.round((us-from)/rate);
  async function sample(id:string,alpha:boolean){
    if(store.project?.id!==p.id)throw Error("Project changed during review");
    const path=await store.assetPath(id);
    const {stdout}=await run(binary("ffmpeg"),["-v","error","-nostdin","-threads","2","-filter_threads","1",
      ...(alpha?await alphaInputOptions(path):[]),"-ss",String(from/1e6),"-i",path,"-t",String((to-from)/1e6),
      "-an","-vf",`fps=10:round=up:start_time=0,${alpha?"alphaextract,":""}scale=192:108:flags=area`,
      "-pix_fmt","gray","-threads","1","-f","rawvideo","pipe:1"],{encoding:"buffer",timeout:25000,maxBuffer:3000000});
    if(!stdout.length||stdout.length%(192*108))throw Error("Unable to sample source detail");
    return stdout;
  }
  const file=[...(c.masks??[]),...(c.effects??[]).flatMap(e=>e.masks??[])].map(m=>m.source)
    .find(s=>s.kind==="file"&&p.assets.some(a=>a.id===s.assetId&&a.cutoutFor));
  let matte,tracking;
  if(file?.kind==="file"){
    const raw=await sample(file.assetId,true);
    const step=192*108,concerns=[];
    let prev:number|undefined;
    for(let i=0;i<raw.length;i+=step){
      const m=matteQuality(raw.subarray(i,i+step),prev);
      if(m.retry)concerns.push({at:at(from+i/step*100000),share:Math.round(m.share*1000)/1000});
      prev=m.share;
    }
    matte={samples:raw.length/step,reviewCount:concerns.length,inspect:concerns.slice(0,8),
      scope:"First generated matte. Check soft edges or coverage changes in composed frames, including hair and hands."};
  }
  const effect=c.effects?.find(e=>e.from<=from&&e.to>=to&&e.keys?.some(k=>typeof k.params.cx==="number"&&typeof k.params.cy==="number"));
  if(effect){
    const raw=await sample(c.assetId,false);
    const width=paramAt(effect,"width",from),height=paramAt(effect,"height",from);
    const box={width,height,x:paramAt(effect,"cx",from)-width/2,y:paramAt(effect,"cy",from)-height/2};
    try{
      // A second pass must report missing evidence instead of bridging it.
      const source=p.assets.find(a=>a.id===c.assetId);
      const aspect=(source?.width||192)*108/((source?.height||108)*192);
      const path=trackCentres(raw,box,from,100000,false,aspect);
      const drift=path.map(v=>({at:at(v.at),distance:Math.round(1000*Math.hypot(
        v.params.cx-paramAt(effect,"cx",v.at),v.params.cy-paramAt(effect,"cy",v.at)))/1000}));
      tracking={samples:path.length,largest:drift.sort((a,b)=>b.distance-a.distance)[0],
        scope:"Normalized disagreement with a second 10 fps track from the initial box. Verify subject and drift visually."};
    }catch(error){tracking={inconclusive:String(error)};}
  }
  if(!matte&&!tracking)throw Error("Select a clip with a generated matte or a tracked centre effect covering this range");
  return {clipId:id,start,end,matte,tracking};
}
