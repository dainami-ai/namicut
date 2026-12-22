import path from "node:path";
import {Worker} from "node:worker_threads";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {binary,type ProjectStore} from "../../packages/project-core/store";
import {readDelivery,resolveExportPath} from "../../packages/project-core/delivery";
import {compareReference,W,H,FPS,HZ,type Reference} from "../../packages/project-core/reference";

const capture=promisify(execFile);
type Request={revision:number; assetId?:string; compareAssetId?:string; exportId?:string;
  start?:number; end?:number; compareStart?:number; compareEnd?:number; saved?:boolean};

async function sample(file:string,still:boolean,duration:number,from=0,to?:number):Promise<Reference>{
  const start=from,end=still?0:to??Math.min(duration,start+15e6);
  if(still?(start!==0||to!==undefined):(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||
     start<0||end<=start||end>duration||end-start>60e6))throw Error("Choose a source window of up to 60 seconds in microseconds. Omit times for stills.");
  const info=await capture(binary("ffprobe"),["-v","error","-show_entries","stream=codec_type,channels:stream_disposition=attached_pic","-of","json",file],{timeout:10000});
  const streams=JSON.parse(info.stdout).streams as {codec_type:string;channels?:number;disposition?:{attached_pic:number}}[];
  const decode=async(flags:string[])=>{
    const {stdout}=await capture(binary("ffmpeg"),["-v","error","-nostdin","-threads","2","-filter_threads","1",
      ...(start?["-ss",String(start/1e6)]:[]),"-i",file,...(still?[]:["-t",String((end-start)/1e6)]),...flags,"pipe:1"],
      {encoding:"buffer",timeout:45000,maxBuffer:8*1024*1024});
    return stdout;
  };
  let rgb:Buffer|undefined,pcm:Int16Array|undefined;
  if(streams.some(s=>s.codec_type==="video"&&!s.disposition?.attached_pic)){
    rgb=await decode(["-map","0:V:0","-an",...(still?["-frames:v","1"]:[]),
      "-vf",(still?"":"fps="+FPS+":round=up,")+"scale="+W+":"+H+":flags=area","-pix_fmt","rgb24","-threads","1","-f","rawvideo"]);
  }
  const audio=streams.find(s=>s.codec_type==="audio");
  const channels=audio?.channels===1?1:2;
  if(!still&&audio){
    const bytes=await decode(["-map","0:a:0","-vn","-ar",String(HZ),"-ac",String(channels),"-f","s16le"]);
    pcm=new Int16Array(bytes.buffer,bytes.byteOffset,bytes.length/2);
  }
  return new Promise((resolve,reject)=>{
    const worker=new Worker(path.join(__dirname,"reference-worker.cjs"),{workerData:{rgb,pcm,channels,start,end,still}});
    worker.once("error",reject);
    worker.once("message",(result:Reference)=>{
      if(!result.picture&&!result.audio)reject(Error("No usable frames or audio. Try a longer window."));
      else resolve(result);
    });
    worker.once("exit",()=>reject(Error("Reference worker stopped before returning samples")));
  });
}

export async function reference(store:ProjectStore,id:string,r:Request){
  const p=store.project,dir=store.directory;
  function check(){
    if(!store.project||store.project.id!==id||store.project.revision!==r.revision)
      throw Error("Refresh the current project and revision before analysing reference media");
  }
  check();
  if(!p)throw Error("Open a project");
  const {revision,assetId,compareAssetId,exportId}=r;
  if(r.saved){
    if([assetId,compareAssetId,exportId,r.start,r.end,r.compareStart,r.compareEnd].some(x=>x!==undefined))throw Error("Read saved directions separately");
    return {revision,looks:(p.grades??[]).map(g=>({name:g.name,gradeId:g.id,direction:g.direction,
      params:g.params,portrait:g.portrait,curves:g.curves,hasCube:!!g.cube,
      copy:{type:"gradeCopy",gradeId:g.id,sourceProjectId:id,sourceRevision:revision}}))};
  }
  const hasCandidate=assetId&&(exportId||compareAssetId);
  if([assetId,compareAssetId,exportId].some(x=>x!==undefined&&!x.trim())||
     (!assetId&&!exportId)||(compareAssetId&&(!assetId||exportId))||
     (!hasCandidate&&(r.compareStart!==undefined||r.compareEnd!==undefined)))
    throw Error("Choose a reference asset and optionally one candidate asset or export. Or inspect one export.");
  async function asset(key:string,start?:number,end?:number){
    check();
    const a=p!.assets.find(a=>a.id===key);
    if(!a||!["video","image","audio"].includes(a.kind))throw Error("Choose imported media from this project");
    if(a.hdr)throw Error("Reference colour measurements require SDR media");
    return sample(await store.assetPath(key),a.kind==="image",a.duration,start,end);
  }
  async function encoded(start?:number,end?:number){
    const v=(await readDelivery(dir)).exports.find(e=>e.id===exportId);
    if(!v||v.revision!==revision||!(v.duration>0))throw Error("Choose an export of the current revision");
    return sample(await resolveExportPath(dir,v.id),false,v.duration,start,end);
  }
  const target=assetId?await asset(assetId,r.start,r.end):await encoded(r.start,r.end);
  check();
  const candidate=compareAssetId?await asset(compareAssetId,r.compareStart,r.compareEnd):
    assetId&&exportId?await encoded(r.compareStart,r.compareEnd):undefined;
  check();
  return {revision,scope:"Source µs, export relative. 8 fps SDR estimate. Sound uses 10 ms summed channel power (up to stereo), not LUFS. Cuts, motion and pulse are guesses. Inspect shot frames. Deltas are candidate minus reference. RGB curves are optional starting points.",
    target,candidate,delta:candidate?compareReference(target,candidate):undefined};
}
