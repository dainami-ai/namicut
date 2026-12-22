import type { Curves } from "./colour-tables";

// A bounded contact-sheet analysis. All times identify source positions in µs.
export const W=96,H=54,FPS=8,HZ=12000;
const round=(v:number)=>Math.round(v*1000)/1000;
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(v,b));
const pct=(sorted:number[],fraction:number)=>sorted[Math.floor((sorted.length-1)*fraction)]??0;
const median=(v:number[])=>pct([...v].sort((a,b)=>a-b),.5);
const mean=(v:number[])=>v.reduce((a,b)=>a+b,0)/Math.max(1,v.length);
const hex=(v:number[])=>"#"+v.map(n=>Math.round(n).toString(16).padStart(2,"0")).join("");

function pixels(rgb:Uint8Array) {
  const y=new Uint8Array(W*H),hist=new Uint32Array(64);
  let edge=0,x=0,z=0,sat=0;
  for(let i=0;i<y.length;i++){
    const r=rgb[3*i],g=rgb[3*i+1],b=rgb[3*i+2];
    y[i]=Math.round(.213*r+.715*g+.072*b);
    sat+=Math.max(r,g,b)-Math.min(r,g,b);
    hist[(r>>6)*16+(g>>6)*4+(b>>6)]++;
    if(i>=W&&i%W&&Math.abs(y[i]-y[i-1])+Math.abs(y[i]-y[i-W])>38){
      edge++; x+=i%W+.5; z+=Math.floor(i/W)+.5;
    }
  }
  return {y,hist,chroma:round(sat/y.length/255),edges:round(edge/y.length),
    detailCentre:edge?[round(x/edge/W),round(z/edge/H)]:null};
}
type Frame=ReturnType<typeof pixels>;

// Global translation from sparse luminance differences, with an explicit
// unknown for flat frames or motion that does not explain the image change.
function movement(a:Frame,b:Frame){
  const cost=(dx:number,dy:number)=>{
    let err=0,n=0;
    for(let y=5;y<H-5;y+=3)for(let x=7;x<W-7;x+=3){
      const i=y*W+x;
      err+=Math.min(80,Math.abs(a.y[i]-b.y[i+dx+dy*W]));n++;
    }
    return err/n;
  };
  const still=cost(0,0);
  if(still<3) return "still";
  if(a.edges<.02)return "unclear";
  let best=still,x=0,y=0;
  for(let j=-4;j<=4;j++)for(let i=-6;i<=6;i++){
    const c=cost(i,j)+.28*(Math.abs(i)+Math.abs(j));
    if(c<best){best=c;x=i;y=j;}
  }
  if(best>still*.78)return "unclear";
  return Math.abs(x)>=Math.abs(y)?x>0?"right":"left":y>0?"down":"up";
}

export function analysePicture(rgb:Uint8Array,start:number,end:number,still=false){
  const size=W*H*3,n=rgb.length/size;
  if(!n||!Number.isInteger(n)||n>FPS*60+1) throw Error("Incomplete or oversized reference");
  const frames:Frame[]=[],differences:number[]=[],changes:number[]=[],tones:number[][]=[[],[],[],[]];
  let last:Frame|undefined;
  for(let k=0;k<n;k++){
    const chunk=rgb.subarray(k*size,(k+1)*size),f=pixels(chunk);
    frames.push(f);
    for(let i=k%13;i<W*H;i+=13){
      tones[0].push(chunk[i*3]);tones[1].push(chunk[i*3+1]);tones[2].push(chunk[i*3+2]);tones[3].push(f.y[i]);
    }
    if(last){
      let delta=0,dist=0;
      for(let i=0;i<W*H;i++)delta+=Math.abs(f.y[i]-last.y[i]);
      for(let i=0;i<64;i++)dist+=Math.abs(f.hist[i]-last.hist[i]);
      const diff=delta/(255*W*H);
      differences.push(diff);changes.push(.62*diff+.38*dist/(2*W*H));
    }
    last=f;
  }
  const at=(i:number)=>start+Math.round(i*1e6/FPS);
  const cuts:number[]=[];
  for(let i=0;i<changes.length;i++){
    const score=changes[i],near=changes.slice(Math.max(0,i-5),i).concat(changes.slice(i+1,i+6));
    if(score>.15&&score>median(near)*2.1&&score>(changes[i-1]??0)&&score>=(changes[i+1]??0)&&
      i+1-(cuts.at(-1)??-2)>=2)cuts.push(i+1);
  }
  const order=tones[3].map((_,i)=>i).sort((a,b)=>tones[3][a]-tones[3][b]);
  const palette=[.07,.28,.5,.72,.93].map(q=>{
    const group=order.slice(Math.floor(order.length*(q-.055)),Math.ceil(order.length*(q+.055)));
    return hex(tones.slice(0,3).map(channel=>mean(group.map(i=>channel[i]))));
  });
  const channels=tones.map(values=>{
    values.sort((a,b)=>a-b);
    return [.1,.5,.9].map(f=>pct(values,f));
  });
  const starts=[0,...cuts];
  const shots=starts.map((first,j)=>{
    const exclusive=starts[j+1]??n,mid=Math.floor((first+exclusive-1)/2);
    const votes:Record<string,number>={};
    for(let k=first+1;k<exclusive;k++){
      const move=movement(frames[k-1],frames[k]);
      votes[move]=(votes[move]??0)+1;
    }
    const motion=Object.entries(votes).sort((a,b)=>b[1]-a[1])[0]?.[0]??"unknown";
    return {start:at(first),end:exclusive===n?end:at(exclusive),inspect:at(mid),motion,
      detailCentre:frames[mid].detailCentre,edges:frames[mid].edges};
  });
  const lengths=shots.map(s=>s.end-s.start);
  return {frames:n,palette,channels,chroma:round(mean(frames.map(f=>f.chroma))),
    luma:channels[3],change:round(mean(differences)),edges:round(mean(frames.map(f=>f.edges))),
    cutTimes:cuts.map(at),medianShotUs:still?null:median(lengths),
    shots:shots.slice(0,32),moreShots:Math.max(0,shots.length-32)};
}

export function analyseRhythm(audio:Int16Array,start:number,channels:1|2=1){
  const block=channels*HZ/100; // 10 ms transients, including attacks between picture samples
  if(audio.length<block*2)return null;
  const db:number[]=[],flux:number[]=[];
  // Sum channel energies before comparison. Downmixing can cancel opposing
  // channels or make a centre-panned mono source seem 3 dB quieter.
  for(let i=0;i+block<=audio.length;i+=block){
    let sum=0,high=0;
    for(let k=i;k<i+block;k++){
      const x=audio[k]/32768;
      sum+=x*x;high+=(x-(k<channels?0:audio[k-channels]/32768))**2;
    }
    db.push(10*Math.log10(1e-10+sum*channels/block));
    flux.push(Math.sqrt(sum*channels/block)+Math.sqrt(high*channels/block));
  }
  const times:number[]=[];
  for(let i=2;i<flux.length-1;i++){
    const base=median(flux.slice(Math.max(0,i-10),i));
    if(flux[i]>.013&&flux[i]>base*1.65&&flux[i]>flux[i-1]&&flux[i]>=flux[i+1]&&i-(times.at(-1)??-20)>=12)times.push(i);
  }
  // Look for recurring attacks. A pulse is ambiguous at half/double tempo.
  // Weight exact spacings more heavily than near misses. A binary ±20 ms
  // window alone always favours the shortest tied period.
  const attacks=new Set(times);
  let best=0,period=0;
  for(let lag=30;lag<=100&&times.length>=5;lag++){
    const score=times.reduce((sum,t)=>{
      const key=t+lag;
      if(attacks.has(key))return sum+1;
      if(attacks.has(key-1)||attacks.has(key+1))return sum+.92;
      if(attacks.has(key-2)||attacks.has(key+2))return sum+.8;
      return sum;
    },0)/(times.length-1);
    if(score>best){period=lag;best=score;}
  }
  const levels=db.sort((a,b)=>a-b);
  return {channels,rmsMedianDb:round(pct(levels,.5)),rmsHighDb:round(pct(levels,.9)),
    onsets:times.slice(0,96).map(i=>start+i*10000),moreOnsets:Math.max(0,times.length-96),
    pulseBpm:best>=.55?Math.round(6000/period):null,repeatShare:round(best)};
}

export type Reference={start:number;end:number;still:boolean;picture:ReturnType<typeof analysePicture>|null;audio:ReturnType<typeof analyseRhythm>};
export function compareReference(target:Reference,candidate:Reference){
  const a=target.picture,b=candidate.picture;
  const sound=target.audio&&candidate.audio?{rmsHighDb:round(candidate.audio.rmsHighDb-target.audio.rmsHighDb),
    pulseBpm:target.audio.pulseBpm&&candidate.audio.pulseBpm?candidate.audio.pulseBpm-target.audio.pulseBpm:null}:null;
  if(!a||!b){
    if(!sound) throw Error("Reference and candidate lack a common audio or picture stream");
    return {sound};
  }
  // Compare cuts within each selected window, not the absolute media times.
  // Count unmatched cuts in both directions so adding cuts cannot improve a match.
  const cadence=()=>{
    if(target.still||candidate.still)return null;
    const pending=b.cutTimes.map(t=>t-candidate.start);
    const offsets:number[]=[];
    for(const t of a.cutTimes){
      const i=pending.findIndex(v=>Math.abs(v-(t-target.start))<=1e6/FPS);
      if(i>=0)offsets.push(pending.splice(i,1)[0]-(t-target.start));
    }
    return {withinOneSample:offsets.length,missing:a.cutTimes.length-offsets.length,
      extra:pending.length,medianOffsetUs:offsets.length?median(offsets):null};
  };
  const hints:string[]=[];
  const midDelta=b.luma[1]-a.luma[1],contrast=b.luma[2]-b.luma[0]-a.luma[2]+a.luma[0];
  const chroma=round(b.chroma-a.chroma);
  const motion=target.still||candidate.still?null:round(b.change-a.change);
  const shotUs=a.medianShotUs&&b.medianShotUs?b.medianShotUs-a.medianShotUs:null;
  if(Math.abs(midDelta)>12)hints.push(midDelta>0?"Darker midtones in reference":"Brighter midtones in reference");
  if(Math.abs(contrast)>18)hints.push(contrast>0?"Reference has a narrower tonal range":"Reference has more contrast");
  if(Math.abs(chroma)>.05)hints.push(chroma>0?"Reference has less chroma":"Reference has more chroma");
  if(shotUs!==null&&Math.abs(shotUs)>250000)hints.push(shotUs>0?"Reference holds shots for less time":"Reference holds shots for longer");
  if(sound&&Math.abs(sound.rmsHighDb)>2)hints.push(sound.rmsHighDb>0?"Reference has quieter peaks in short-window RMS":"Reference has louder peaks in short-window RMS");
  if(motion!==null&&Math.abs(motion)>.04)hints.push(motion>0?"Less frame-to-frame change in reference":"More frame-to-frame change in reference");
  // Gentle monotone RGB curves. Never force a low-contrast or monochromatic
  // shot to span a target's entire range. Agent decides whether to apply.
  const curves:Curves={};
  for(const [j,key] of (["red","green","blue"] as const).entries()){
    const knots:[number,number][]=[[0,0]];
    b.channels[j].forEach((v,i)=>{
      const x=v/255;
      if(x-knots.at(-1)![0]<.065||x>.935)return;
      const shift=clamp((a.channels[j][i]-v)/255,-.16,.16)*.72;
      knots.push([round(x),round(clamp(x+shift,knots.at(-1)![1]+.02,.96))]);
    });
    knots.push([1,1]);curves[key]=knots;
  }
  return {sound,median:midDelta,contrast,chroma,shotUs,cadence:cadence(),motion,hints,suggestedCurves:curves};
}
