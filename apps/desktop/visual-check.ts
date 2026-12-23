import {execFile} from "node:child_process";
import {promisify} from "node:util";
import sharp from "sharp";
import {uid,type BatchableCommand,type Command,type Project} from "../../packages/project-core";
import {binary,type ProjectStore} from "../../packages/project-core/store";
import {frameIndexAt} from "../../packages/project-core/frames";
import {readDelivery,resolveExportPath} from "../../packages/project-core/delivery";
import {pictureStats,flags,whiteBalance,portraitShader,detailShader,replaceLook} from "../../packages/project-core/picture";
import {correction,signature} from "./colour-match";

const capture=promisify(execFile), W=160,H=90;
async function sample(file:string,us?:number) {
  const {stdout}=await capture(binary("ffmpeg"),["-v","error","-nostdin","-threads","2","-filter_threads","1",
    ...(us===undefined?[]:["-ss",String(us/1e6)]),"-i",file,"-map","0:v:0","-frames:v","1",
    "-vf","scale=160:90:flags=area","-pix_fmt","rgb24","-threads","1","-f","rawvideo","pipe:1"],
    {encoding:"buffer",timeout:15000,maxBuffer:65536});
  if(stdout.length!==W*H*3) throw Error("No complete picture at this time");
  return stdout;
}
function current(store:ProjectStore,revision:number,id?:string) {
  const p=store.project;
  if(!p||p.revision!==revision||(id && p.id!==id)) throw Error("Refresh the changed project before checking the picture");
  return p;
}
type Request={clipIds:string[];referenceAssetId?:string;strength?:number;protection?:number;colour?:boolean;denoise?:number;sharpen?:number};
async function inspect(store:ProjectStore,revision:number,r:Request,apply:boolean){
  const p=current(store,revision);
  const {clipIds,referenceAssetId,strength=1,protection=.45,denoise=0,sharpen=0,colour=true}=r;
  if(!Array.isArray(clipIds)||!clipIds.length||clipIds.length>8||typeof colour!=="boolean"||
    ![strength,protection,denoise,sharpen].every(n=>Number.isFinite(n)&&n>=0&&n<=1))
    throw Error("Choose 1–8 clips and strengths between zero and one");
  if(!colour && (referenceAssetId||(!denoise&&!sharpen))) throw Error("Detail-only correction requires denoise or sharpen and no reference");
  async function read(id:string,start=0,duration?:number) {
    const a=p.assets.find(v=>v.id===id);
    if(!a||a.hdr||a.kind==="audio") throw Error("Select SDR video or still media");
    const path=await store.assetPath(id), frames:Buffer[]=[];
    for(const f of a.kind==="image"?[0]:[.2,.5,.8]){
      current(store,revision,p.id);
      frames.push(await sample(path,a.kind==="image"?undefined:start+f*(duration??a.duration)));
    }
    return frames;
  }
  const ref=referenceAssetId?signature(Buffer.concat(await read(referenceAssetId))):null;
  const commands:BatchableCommand[]=[],shots=[];
  let last:number|undefined;
  for(const id of new Set(clipIds)){
    const c=p.clips.find(v=>v.id===id),a=p.assets.find(v=>v.id===c?.assetId);
    if(!c||!a||a.kind!=="video"||c.sourceStream==="audio"||a.id===referenceAssetId)
      throw Error("Choose video targets separate from the reference");
    const frames=await read(a.id,c.in,c.duration*(c.speed??1));
    const samples=frames.map(buf=>pictureStats(buf,W)),warnings=new Set(samples.flatMap(flags));
    const stats=[...samples].sort((a,b)=>a.median-b.median)[1];
    const delta=last===undefined?null:stats.median-last;
    last=stats.median;
    if(delta!==null && Math.abs(delta)>35) warnings.add("large brightness change from prior target");
    if(!stats.neutral&&!ref) warnings.add("no reliable neutral colour");
    const ratio=(a.width??W)/(a.height??H)*p.canvas.height/p.canvas.width;
    const width=Math.min(1,1/ratio),height=Math.min(1,ratio);
    const {x,y}=stats.skin??{x:.5,y:.5};
    const fillCrop={x:Math.max(0,Math.min(1-width,x-width/2)),y:Math.max(0,Math.min(1-height,y-height/2)),width,height};
    if(width*height<.8) warnings.add("filling the canvas would crop substantial content");
    const params={...whiteBalance(stats,strength),...(ref?correction(ref,signature(Buffer.concat(frames)),strength):{}),protection,saturation:1};
    shots.push({clipId:id,samples,warnings:[...warnings],medianDelta:delta,fillCrop,params});
    if(apply){
      if(colour){
        if(stats.high<=10||c.effects?.some(e=>e.type==="colour"||e.type==="custom"&&
          (e.gradeId||e.code!==portraitShader&&e.code!==detailShader)))
          throw Error("Choose visible ungraded shots or adjust the existing look manually");
        commands.push(replaceLook(p,c,portraitShader,params));
      }
      if(denoise||sharpen) commands.push(replaceLook(p,c,detailShader,{denoise,sharpen}));
    }
  }
  current(store,revision,p.id);
  return {shots,commands};
}
export async function pictureFix(store:ProjectStore,revision:number,r:Request):Promise<Command>{
  return {type:"batch",commands:(await inspect(store,revision,r,true)).commands};
}

export function subjectBackground(p:Project,r:{clipId:string;matteId:string;mode:string;amount?:number;softness?:number;grow?:number}):Command{
  const c=p.clips.find(v=>v.id===r.clipId),a=p.assets.find(v=>v.id===r.matteId);
  if(!c||!a?.cutoutFor||a.cutoutFor!==c.assetId||c.sourceStream==="audio")
    throw Error("Use the cutout generated for this clip's source");
  const source={kind:"file",assetId:a.id,channel:"alpha"} as const;
  const edge={softness:r.softness??.06,grow:r.grow??0,source};
  if(r.mode==="keep"&&!c.masks?.length)
    return {type:"maskAdd",target:c.id,mask:{mode:"keep",...edge}};
  if(r.mode==="blur"&&!c.effects?.some(e=>e.type==="blur"))
    return {type:"effectAdd",clipId:c.id,effect:{type:"blur",from:0,to:p.assets.find(v=>v.id===c.assetId)!.duration,
      params:{amount:r.amount??24},masks:[{id:uid(),mode:"cut",...edge}]}};
  throw Error("Choose keep or blur. Adjust existing masks or blur explicitly.");
}

export async function visualCheck(store:ProjectStore,r:Request & {revision:number;exportId?:string;times?:number[]},render:(t:number)=>Promise<Buffer>){
  const p=current(store,r.revision),dir=store.directory;
  if(!r.exportId) return {revision:r.revision,scope:"Unedited source at 20%, 50%, 80%. Skin colour and fill crop are estimates.",
    shots:(await inspect(store,r.revision,r,false)).shots};
  const v=(await readDelivery(dir)).exports.find(e=>e.id===r.exportId);
  if(!v||v.revision!==r.revision||v.kind&&v.kind!=="video"||!(v.fps>0&&v.duration>0)) throw Error("Choose a video export of this revision");
  const start=(v.settings?.range as {start?:number})?.start??0;
  const times=r.times??[.15,.5,.85].map(f=>Math.floor(f*v.duration));
  if(!Array.isArray(times)||!times.length||times.length>6||times.some(t=>!Number.isSafeInteger(t)||t<0||t>=v.duration))
    throw Error("Choose one to six times in microseconds relative to the exported video");
  const path=await resolveExportPath(dir,v.id),samples=[];
  for(const t of times){
    current(store,r.revision,p.id);
    const frame=frameIndexAt(t,v.fps),time=start+Math.round(frame*1e6/v.fps);
    const encoded=await sample(path,Math.max(0,frame-.1)*1e6/v.fps);
    const preview=await sharp(await render(time)).resize(W,H,{fit:"fill"}).removeAlpha().raw().toBuffer();
    if(preview.length!==encoded.length) throw Error("Preview format unavailable");
    let total=0,large=0;
    for(let i=0;i<preview.length;i++){
      const d=Math.abs(encoded[i]-preview[i]);total+=d;if(d>35)large++;
    }
    const stats=pictureStats(encoded,W),warnings=flags(stats);
    if(total/preview.length>9||large/preview.length>.06) warnings.push("inspect preview and export mismatch");
    samples.push({time,frame,meanError:Math.round(100*total/preview.length)/100,stats,warnings});
  }
  current(store,r.revision,p.id);
  return {revision:r.revision,exportId:v.id,scope:"Sampled 160x90 RGB, mean absolute channel difference out of 255",samples};
}
