// Speech heuristics use short 8 kHz mono windows. Quiet and active masks always
// come from the input so turning everything down cannot improve the score.
export const methods = ["denoise","enhance","deecho","level","normalize","separate"] as const;
export type Method = typeof methods[number];
export type Policy = "balanced" | "preserve" | "isolate";
export type SpeechTrial = {
  method: Method;
  sampleStartUs?: number;
  noiseDropDb?: number;
  similarity?: number;
  echoDrop?: number;
  rangeDropDb?: number;
  score?: number;
  rejected?: string;
};
export type SpeechReport = {
  startsUs: number[];
  selected: Method | "original";
  reason: string;
  trials: SpeechTrial[];
  floorDb: number;
  filterFloorDb: number;
  contrastDb: number;
  levelRangeDb: number;
  humHz: number;
  final?: {lufs:number; peakDb:number; monoPeakDb:number; samples:number; similarity:number};
};

export function sampleRanges(duration:number, starts?:number[]) {
  if (!Number.isSafeInteger(duration) || duration<200000) throw Error("Choose at least 0.2 s of audio");
  if (starts !== undefined && (!Array.isArray(starts) || !starts.length || starts.length>3 ||
    starts.some(t=>!Number.isSafeInteger(t) || t<0 || t>duration-200000) || new Set(starts).size!==starts.length))
    throw Error("Choose one to three distinct sampleStartsUs inside the source");
  const length=starts ? 6000000 : duration<=12000000 ? duration : Math.min(6000000,Math.floor(duration/3));
  return (starts ?? (length===duration ? [0] : [0,Math.floor((duration-length)/2),duration-length]))
    .map(start=>({start,length:Math.min(length,duration-start)}));
}

const db=(v:number)=>10*Math.log10(Math.max(1e-12,v));
const round=(v:number)=>Math.round(v*100)/100;
const percentile=(sorted:number[],q:number)=>sorted[Math.floor((sorted.length-1)*q)];
function levels(x:Float32Array) {
  const out:number[]=[];
  for(let i=0;i+160<=x.length;i+=160) {
    let power=0;
    for(let j=i;j<i+160;j++) power+=x[j]*x[j];
    out.push(db(power/160));
  }
  return out;
}

// Count a mains tone only when it persists across half-second windows.
function hum(x:Float32Array) {
  const windows=Math.floor(x.length/4000);
  if (windows<2) return 0;
  let best=0,frequency=0;
  for (const hz of [50,60,100,120]) {
    const coefficient=2*Math.cos(2*Math.PI*hz/8000);
    const power:number[]=[];
    for(let n=0;n<windows;n++) {
      let a=0,b=0;
      for(let i=n*4000;i<(n+1)*4000;i++){
        const v=x[i]+coefficient*a-b;
        b=a; a=v;
      }
      power.push(2*(a*a+b*b-coefficient*a*b)/4000**2);
    }
    power.sort((a,b)=>a-b);
    const low=percentile(power,.2);
    if(low>best && low>1e-6 && percentile(power,.8)<low*4){best=low;frequency=hz;}
  }
  return frequency;
}

export function speechStats(x:Float32Array) {
  const frames=levels(x);
  if(frames.length<10 || !frames.every(Number.isFinite)) throw Error("Need at least 0.2 s of decodable audio");
  const sorted=[...frames].sort((a,b)=>a-b);
  const floor=percentile(sorted,.05), high=percentile(sorted,.9);
  // Compare the loudest 20 ms in each half second of sustained activity.
  const peaks:number[]=[];
  for(let i=0;i+25<=frames.length;i+=25) {
    const peak=Math.max(...frames.slice(i,i+25));
    if(peak>Math.max(-60,floor+6)) peaks.push(peak);
  }
  peaks.sort((a,b)=>a-b);
  return {frames,high,floorDb:round(floor),contrastDb:round(high-floor),humHz:hum(x),
    levelRangeDb:peaks.length>=5 ? round(percentile(peaks,.9)-percentile(peaks,.1)):0};
}

export function candidates(stats:ReturnType<typeof speechStats>,policy:Policy,echo:boolean,
                           allowed?:Method[],target?:number):Method[] {
  if(stats.high < -65) return [];
  if(policy==="isolate") return ["separate"];
  if(allowed) return allowed;
  const options:Method[]=[];
  if(echo) options.push("deecho");
  const noisy=stats.contrastDb<32 && stats.floorDb>-60;
  if(noisy || stats.humHz) options.push("denoise");
  if(stats.levelRangeDb>12) options.push("level");
  if(policy==="balanced" && noisy && stats.contrastDb<20 && !echo) options.push("separate");
  if(target!==undefined) options.push("normalize");
  return options;
}

export function compareSpeech(x:Float32Array,y:Float32Array,method:Method,policy:Policy,
                              delay?:number):SpeechTrial {
  if(Math.abs(y.length-x.length)>2) return {method,rejected:"duration changed"};
  const before=speechStats(x),after=speechStats(y);
  let aa=0,bb=0,ab=0,quietA=0,quietB=0,missed=0,active=0;
  for(let i=0;i<Math.min(x.length,y.length);i++) {
    const n=Math.floor(i/160),a=x[i],b=y[i];
    if(before.frames[n]>=before.high-6){
      aa+=a*a; bb+=b*b; ab+=a*b;
      if(i%160===0){
        active++;
        if(after.frames[n]<after.high-24) missed++;
      }
    }
    if(before.frames[n]<=before.floorDb+1.5){quietA+=a*a;quietB+=b*b;}
  }
  const similarity=ab/Math.sqrt(aa*bb+1e-24);
  const noiseDrop=quietA<1e-8?0:db(quietA)-db(quietB)+db(bb)-db(aa);
  const rangeDrop=before.levelRangeDb-after.levelRangeDb;
  function repeat(v:Float32Array,lag:number) {
    let a=0,b=0,dot=0;
    for(let i=lag+2;i<v.length;i++) {
      const l=v[i]-2*v[i-1]+v[i-2],r=v[i-lag]-2*v[i-lag-1]+v[i-lag-2];
      a+=l*l;b+=r*r;dot+=l*r;
    }
    return Math.abs(dot)/Math.sqrt(a*b+1e-24);
  }
  const echoDrop=delay ? repeat(x,delay)-repeat(y,delay) : 0;
  const trial:SpeechTrial={method,similarity:round(similarity),noiseDropDb:round(noiseDrop),
    rangeDropDb:round(rangeDrop),echoDrop:round(echoDrop)};
  if(!Number.isFinite(similarity) || after.high < -75 || !active || missed>active*.1 ||
     similarity<(policy==="isolate" ? .35 : policy==="preserve" ? .88 : .72))
    return {...trial,rejected:"lost or changed active audio"};
  if(method==="deecho" && echoDrop<.06) return {...trial,rejected:"repeat did not improve"};
  if(method==="level") return rangeDrop>=2 ? {...trial,score:round(rangeDrop)} :
    {...trial,rejected:"no clear improvement in speech levels"};
  const score=Math.min(22,noiseDrop)+echoDrop*60-(1-similarity)*18;
  if(policy==="isolate" || method==="normalize") return {...trial,score:0};
  return score>=1 ? {...trial,score:round(score)} : {...trial,rejected:"no clear gain over the original"};
}
