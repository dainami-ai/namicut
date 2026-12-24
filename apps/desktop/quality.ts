import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {duration,type Project,type Rect} from "../../packages/project-core";
import {binary,type ProjectStore} from "../../packages/project-core/store";
import {readDelivery,resolveExportPath,type ExportRecord} from "../../packages/project-core/delivery";
import {detail} from "./quality-detail";
import {bedMatch,audible,inside,endOf,estimateDelay,HEIGHT,SAMPLE_FPS,scanPicture,timelineReview,WIDTH,type WindowUs} from "../../packages/project-core/quality";
import {speechStats} from "../../packages/project-core/speech-quality";
import {audibleCuts,cutJumps,soundFacts} from "../../packages/export/preview";
import {visualCheck} from "./visual-check";

const run=promisify(execFile);
type Request={revision:number; start?:number;end?:number;exportId?:string;compareExportId?:string;region?:Rect;detailClipId?:string;musicAssetId?:string;musicStart?:number; times?:number[]};
const maxWindow=12000000;
function origin(e:ExportRecord){
  const start=(e.settings?.range as {start?:number})?.start??0;
  if(!Number.isSafeInteger(start)||start<0)throw Error("Invalid export range");
  return start;
}

async function decode(file:string,start:number,length:number,video:boolean,nativeAudio=false){
  const {stdout}=await run(binary("ffmpeg"),["-v","error","-nostdin","-threads","2","-filter_threads","1",
    "-ss",String(start/1e6),"-i",file,"-t",String(length/1e6),
    ...(video?["-map","0:V:0","-an","-vf",`fps=${SAMPLE_FPS}:round=up,scale=${WIDTH}:${HEIGHT}:flags=area`,
      "-pix_fmt","rgb24","-threads","1","-f","rawvideo"]:["-map","0:a:0","-vn",
        ...(nativeAudio?[]:["-af","aresample=8000:ochl=mono:rematrix_maxval=1"]),"-f","f32le"]),"pipe:1"],
    {encoding:"buffer",timeout:30000,maxBuffer:10*1024*1024});
  return stdout;
}
async function audio(file:string,start:number,length:number,nativeAudio=false){
  const b=await decode(file,start,length,false,nativeAudio);
  if(!b.length)throw Error("No audio in the requested sample");
  return new Float32Array(b.buffer,b.byteOffset,b.length/4);
}

async function inspect(store:ProjectStore,dir:string,p:Project,e:ExportRecord,w:WindowUs,region:Rect|undefined,current:boolean,bed?:Float32Array){
  const file=await resolveExportPath(dir,e.id),offset=w.start-origin(e),length=w.end-w.start;
  const {stdout}=await run(binary("ffprobe"),["-v","error","-show_entries",
    "stream=codec_type,channels,sample_rate,width,height,avg_frame_rate,start_time,duration:format=duration","-of","json",file],{timeout:12000});
  type Stream={codec_type:string;channels?:number;sample_rate?:string;width?:number;height?:number;avg_frame_rate?:string;start_time?:string;duration?:string};
  const info=JSON.parse(stdout) as {streams:Stream[];format:{duration?:string}};
  const v=info.streams.find(s=>s.codec_type==="video"),a=info.streams.find(s=>s.codec_type==="audio");
  const [num,den]=(v?.avg_frame_rate??"0/1").split("/").map(Number);
  const fps=den?num/den:0, lengthUs=Math.round(Number(info.format.duration)*1e6);
  const warnings:string[]=[];
  if(e.kind!=="audio"&&(!v||v.width!==e.width||v.height!==e.height||Math.abs(fps-e.fps)>.05))
    warnings.push("Video stream, resolution or fps differs from delivery record");
  if(!Number.isFinite(lengthUs)||Math.abs(lengthUs-e.duration)>Math.max(60000,1e6/(e.fps||24)))
    warnings.push("Check file duration against delivery record");
  if(v&&a&&(Math.abs(Number(v.duration)-Number(a.duration))>.08||Math.abs(Number(v.start_time)-Number(a.start_time))>.08))
    warnings.push("Audio and picture stream boundaries differ by over 80 ms");
  const picture=v?scanPicture(await decode(file,offset,length,true),w.start,region):undefined;
  if(picture?.intervals.some(i=>i.kind==="lowDetailRegion"))warnings.push("Low-detail region for at least 1 s. Verify the panel finished loading and shows the expected result.");
  const active=current?p.clips.filter(c=>audible(p,c)&&inside(c,w)):[];
  if(active.length&&!a)warnings.push("Missing audio stream despite audible timeline clips");
  let sound;
  if(a){
    // Test peaks on the recorded channels. A summed mono signal can exceed
    // full scale even when neither channel clips, or cancel a real overload.
    const channels=a.channels,rate=Number(a.sample_rate);
    if(!channels||channels>2||!Number.isSafeInteger(rate)||rate<=0||rate>96000)
      throw Error("Review a mono or stereo export at up to 96 kHz");
    const decoded=await audio(file,offset,length,true);
    const facts=soundFacts(decoded,channels,rate,w.start);
    const pcm=await audio(file,offset,length);
    const stats=pcm.length>=1600?speechStats(pcm):undefined;
    const cuts=current?audibleCuts(p,w).filter(t=>t>=w.start+250000 && t<=w.end-250000):[];
    const jumps=cutJumps(decoded,channels,rate,w.start,cuts);
    if(jumps.length)warnings.push("Level changes of at least 6 dB at edits. Check the reported joins.");
    if(active.length && facts.silences.some(s=>s.end-s.start>=5e6))warnings.push("At least 5 s of quiet audio. Check for missing speech or intentional pauses.");
    if(facts.clipping.samples)warnings.push("High sample peaks in the decoded export. Check the indicated times.");
    if(active.length&&facts.peakDb< -60)warnings.push("Near silence despite active audio clips");
    if(stats?.humHz)warnings.push(`Persistent ${stats.humHz} Hz tone`);
    if(stats && stats.floorDb> -48 && stats.contrastDb<25)warnings.push("Raised audio floor. Check for ambience, music or continuous speech.");
    let sync=null;
    const clip=active[0];
    if(stats && active.length===1 && clip.start<=w.start && endOf(clip)>=w.end &&
      (clip.speed??1)===1 && clip.assetId && length>=1e6){
      if(store.project?.id!==p.id||store.directory!==dir)throw Error("Project changed during review");
      const ref=await audio(await store.assetPath(clip.assetId),clip.in+w.start-clip.start,length);
      if(ref.length>=1600)sync=estimateDelay(speechStats(ref).frames,stats.frames);
      if(sync&&Math.abs(sync.delayMs)>=80)warnings.push("Check audio alignment against source");
    }
    const musicCorrelation=bed?bedMatch(bed,pcm):undefined;
    if(musicCorrelation && musicCorrelation>.15)warnings.push("Shared waveform with selected music. Check for bleed.");
    sound={...facts,channels,sampleRate:rate,jumps,musicCorrelation,floorDb:stats?.floorDb,contrastDb:stats?.contrastDb,humHz:stats?.humHz,sync};
  }
  return {id:e.id,revision:e.revision,width:v?.width,height:v?.height,fps,durationUs:lengthUs,
    audioStream:!!a,warnings,picture,sound};
}

export async function quality(store:ProjectStore,id:string,r:Request,render:(t:number)=>Promise<Buffer>){
  const p=store.project,dir=store.directory;
  function check(){
    if(!store.project||store.project.id!==id||store.project.revision!==r.revision||store.directory!==dir)
      throw Error("Refresh the project and revision before reviewing");
  }
  check();
  if(!p)throw Error("Open a project");
  const {region,exportId,compareExportId,times,detailClipId,musicAssetId,musicStart=0}=r;
  if(region&&(![region.x,region.y,region.width,region.height].every(Number.isFinite)||
    region.x<0||region.y<0||region.width<=0||region.height<=0||region.x+region.width>1||region.y+region.height>1))
    throw Error("Choose a normalized region inside the picture");
  if(!exportId&&(compareExportId||times||region||musicAssetId))throw Error("Choose a current exportId to inspect media");
  const records=exportId?(await readDelivery(dir)).exports:[];
  function record(key:string){
    const e=records.find(v=>v.id===key);
    if(!e||e.kind&&e.kind!=="video"&&e.kind!=="audio")throw Error("Use result.exportId from the completed job or the matching delivery.exports entry in this project. A job ID only tracks progress.");
    return e;
  }
  const e=exportId?record(exportId):undefined;
  if(e&&e.revision!==r.revision)throw Error("Use a current export. Pass an earlier version as compareExportId.");
  const from=e?origin(e):0,until=e?from+e.duration:duration(p);
  const start=r.start??from,end=r.end??(e?Math.min(start+maxWindow,until):until);
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<from||end<=start||end>until||e&&end-start>maxWindow)
    throw Error("Choose timeline microseconds inside the edit. Export samples are limited to 12 seconds.");
  const window={start,end};
  check();
  const timeline=timelineReview(p,window);
  const sourceDetail=detailClipId?await detail(store,p,detailClipId,window):undefined;
  check();
  const base={projectId:id,revision:r.revision,window,timeline,sourceDetail};
  if(!e)return base;
  const old=compareExportId?record(compareExportId):undefined;
  if(old&&(old.id===e.id||origin(old)>start||origin(old)+old.duration<end))throw Error("Choose a different export covering the same timeline interval");
  if(times&&(!Array.isArray(times)||!times.length||times.length>6||times.some(t=>!Number.isSafeInteger(t)||t<start||t>=end)||e.kind==="audio"))
    throw Error("Choose 1–6 timeline frame times within the sampled video window");
  let bed;
  if(musicAssetId){
    const a=p.assets.find(v=>v.id===musicAssetId && v.hasAudio);
    if(!a||!Number.isSafeInteger(musicStart)||musicStart<0||musicStart>=a.duration)throw Error("Choose a music asset and aligned source start");
    bed=await audio(await store.assetPath(musicAssetId),musicStart,end-start);
    check();
  }
  const encoded=await inspect(store,dir,p,e,window,region,true,bed);
  check();
  const alternative=old?await inspect(store,dir,p,old,window,region,false,bed):undefined;
  check();
  const parity=times?await visualCheck(store,{revision:r.revision,exportId:e.id,clipIds:[],times:times.map(t=>t-from)},render):undefined;
  check();
  return {...base,encoded,alternative,parity,region,nextStart:end<until?end:undefined,
    limits:"8 fps samples. Region affects motion and low-detail checks. These cannot read UI text or verify outcomes. Holds and colour steps may be deliberate. Levels and peak counts use original channels. 8 kHz mono estimates cannot prove music removal or lip sync. Sync compares a single normal-speed clip with its source when distinctive, otherwise null. Earlier exports have no current timeline checks. Inspect the actual frames and sound before delivery."};
}
