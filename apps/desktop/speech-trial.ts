import { promises as fs } from "node:fs";
import path from "node:path";
import { candidates, compareSpeech, methods, sampleRanges, speechStats, type Method, type Policy, type SpeechReport } from "../../packages/project-core/speech-quality";
import { echoEstimate } from "./echo";

export type AutoOptions = { policy?:Policy; compareOnly?:boolean; sampleStartsUs?:number[]; methods?:Method[] };
export function autoOptions(req:AutoOptions, duration:number) {
  const {policy="balanced",compareOnly=false,methods:allowed,sampleStartsUs}=req;
  if(!["balanced","preserve","isolate"].includes(policy) || typeof compareOnly!=="boolean")
    throw Error("Choose balanced, preserve or isolate and a boolean compareOnly");
  if(allowed!==undefined && (!Array.isArray(allowed) || !allowed.length || allowed.length>methods.length ||
    new Set(allowed).size!==allowed.length || allowed.some(m=>!methods.includes(m) ||
    (policy==="preserve" && m==="separate") || (policy==="isolate" && m!=="separate"))))
    throw Error("Choose distinct processing methods consistent with the speech policy");
  return {policy,compareOnly,methods:allowed,ranges:sampleRanges(duration,sampleStartsUs)};
}

type FF = (...args:string[])=>Promise<string>;
export type AutoPlan = ReturnType<typeof autoOptions>;
type Range = AutoPlan["ranges"][number];

async function excerpt(ff:FF,src:string,ranges:Range[],out:string,padSource=false) {
  const inputs=ranges.flatMap(r=>["-ss",String(r.start/1e6),"-t",String(r.length/1e6),"-i",src]);
  // Audio can end just before the last video frame. Match the render grid on
  // the original only, keeping the duration check strict on processed audio.
  const join=ranges.map((range,i)=>{
    const pad=padSource ? `aresample=48000:first_pts=0,apad=pad_len=4800,atrim=end_sample=${Math.round(range.length*48000/1e6)},` : "";
    return "["+i+":a:0]"+pad+"asetpts=PTS-STARTPTS[s"+i+"];";
  }).join("")+
    ranges.map((_,i)=>"[s"+i+"]").join("")+"concat=n="+ranges.length+":v=0:a=1[excerpt]";
  await ff(...inputs,"-filter_complex_threads","1","-filter_complex",join,"-map","[excerpt]","-ar","48000","-c:a","pcm_f32le",out);
}

async function readSample(ff:FF,tmp:string,source:string) {
  const file=path.join(tmp,"level.raw");
  await ff("-y","-i",source,"-t","18","-map","0:a:0","-ac","1","-ar","8000","-f","f32le",file);
  const raw=await fs.readFile(file);
  return new Float32Array(raw.buffer,raw.byteOffset,raw.length/4);
}

function windows(sample:Float32Array,plan:AutoPlan) {
  let offset=0;
  return plan.ranges.map(({start,length})=>{
    const next=offset+Math.round(length*8000/1e6);
    const data=sample.subarray(offset,next);
    offset=next;
    return {start,data};
  });
}

// A quiet ending must not hide a noisy opening. Rank by the best demonstrated
// benefit, but veto a treatment if it loses active sound in any sampled region.
function assess(sample:Float32Array,result:Float32Array,method:Method,plan:AutoPlan,delay?:number) {
  const overall=compareSpeech(sample,result,method,plan.policy,delay);
  if(plan.ranges.length===1 || overall.similarity===undefined) return overall;
  const outputs=windows(result,plan);
  let best=overall;
  for(const [i,w] of windows(sample,plan).entries()) {
    if(speechStats(w.data).high < -65) continue;
    const part=compareSpeech(w.data,outputs[i].data,method,plan.policy,delay);
    if(part.similarity===undefined || part.rejected==="lost or changed active audio")
      return {...part,sampleStartUs:w.start};
    if((part.score??-Infinity)>(best.score??-Infinity)) best={...part,sampleStartUs:w.start};
  }
  return best;
}

export async function audition(ff:FF,tmp:string,src:string,plan:AutoPlan,target:number|undefined,
    render:(method:Method,hum:number,filterFloor:number,repeat:ReturnType<typeof echoEstimate>,samples:number)=>Promise<string>,
    signal:AbortSignal) {
  await excerpt(ff,src,plan.ranges,"probe.wav",true);
  const sample=await readSample(ff,tmp,"probe.wav");
  const stats=speechStats(sample);
  const regions=windows(sample,plan);
  const sections=regions.map(w=>speechStats(w.data));
  const repeat=regions.map(w=>echoEstimate(w.data.subarray(0,48000))).find(Boolean);
  const choices=new Set([stats,...sections].flatMap(s=>candidates(s,plan.policy,!!repeat,plan.methods,target)));
  // A light noise bed needs a lower spectral floor to avoid cutting consonants.
  const filterFloorDb=Math.round(Math.max(-50,Math.min(-28,Math.max(...sections.map(s=>s.floorDb))+6)));
  const report:SpeechReport={startsUs:plan.ranges.map(r=>r.start),selected:"original",trials:[],
    reason:"No clear benefit from processing",floorDb:stats.floorDb,filterFloorDb,contrastDb:stats.contrastDb,
    humHz:stats.humHz || sections.find(s=>s.humHz)?.humHz || 0,levelRangeDb:stats.levelRangeDb};
  let best=-Infinity;
  for(const method of choices){
    signal.throwIfAborted();
    if(method==="deecho" && !repeat) {
      report.trials.push({method,rejected:"no reliable single echo"});
      continue;
    }
    try {
      const output=await render(method,report.humHz,filterFloorDb,repeat,sample.length*6);
      const trial=assess(sample,await readSample(ff,tmp,output),method,plan,repeat && repeat.delayMs*8);
      report.trials.push(trial);
      if(trial.score!==undefined && trial.score>best) {
        best=trial.score;
        report.selected=method;
        report.reason=method==="normalize"?"Requested loudness":plan.policy==="isolate"?"Voice isolation requested":
          "Best measured balance of noise reduction, level consistency and active audio retention";
      }
    } catch(e) {
      signal.throwIfAborted();
      report.trials.push({method,rejected:String((e as Error).message).slice(0,200)});
    }
  }
  if(report.selected==="original"){
    if(sections.every(s=>s.high < -65)) report.reason="No reliable active audio in the sample";
    else if(plan.policy==="isolate") report.reason="Voice isolation unavailable or unsafe. Original retained";
    else if(!report.trials.length) report.reason="No clear speech repair needed in the sampled ranges";
  }
  return {report,repeat,sample};
}

export async function measureAudio(ff:FF,args:string[],filters:string[],mono:boolean) {
  const chain=[...filters,...(mono?["aformat=channel_layouts=mono"]:[]),"loudnorm=print_format=json"];
  const log=await ff("-v","info","-nostats",...args,"-af",chain.join(","),"-f","null","-");
  const data=JSON.parse(log.slice(log.lastIndexOf("{"),log.lastIndexOf("}")+1));
  return {peak:Number(data.input_tp),lufs:Number(data.input_i)};
}

// Verify the actual rendered WAV at the same positions, including the endpoint
// of the last sample. Rendering a long input can differ from processing excerpts.
export async function checkRender(ff:FF,tmp:string,file:string,plan:AutoPlan,
    sample:Float32Array,method:Method,delay?:number) {
  await excerpt(ff,file,plan.ranges,"check.wav");
  const check=assess(sample,await readSample(ff,tmp,"check.wav"),method,plan,delay);
  if(check.rejected) throw Error("Full render check failed: "+check.rejected);
  const {peak,lufs}=await measureAudio(ff,["-i",file],[],false);
  const mono=await measureAudio(ff,["-i",file],[],true);
  if(![peak,lufs,mono.peak].every(Number.isFinite) || Math.max(peak,mono.peak)>-1.45)
    throw Error("Unsafe or silent render. Original retained");
  return {lufs,peakDb:peak,monoPeakDb:mono.peak,similarity:check.similarity!};
}
