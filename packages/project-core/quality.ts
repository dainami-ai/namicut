import { duration, laneRole, timelineTranscript, type Clip, type Project, type Rect } from "./index";
import { browserInfo } from "./browser-demo";
import { toTimeline, zoomPieces } from "./zooms";
import { flags, pictureStats } from "./picture";

export type WindowUs = {start:number; end:number};
export type Finding = {kind:string; at:number; check:string; ids:string[]};
export const endOf = (c:Clip) => c.start+c.duration;
export const inside = (c:Clip,w:WindowUs) => c.start<w.end && endOf(c)>w.start;

export function audible(p:Project,c:Clip) {
  return c.sourceStream!=="picture" && !c.muted && c.volume>0 &&
    !p.tracks.find(t=>t.id===c.trackId)?.muted && p.assets.some(a=>a.id===c.assetId && a.hasAudio);
}

// Evidence for a reviewer. Nothing here rewrites the edit or determines creative intent.
export function timelineReview(p:Project, w:WindowUs) {
  const notes:Finding[]=[];
  function note(kind:string,at:number,check:string,...ids:string[]) {
    notes.push({kind,at,check,ids});
  }
  const clips=p.clips.filter(c=>inside(c,w)).sort((a,b)=>a.start-b.start);
  const sound=clips.filter(c=>audible(p,c));
  const demos=p.tracks.find(t=>t.id==="video")?.hidden ? [] : clips.filter(c=>c.trackId==="video" && c.assetId && browserInfo(p,c.assetId));
  if(demos.length) {
    const pieces=zoomPieces(p);
    for(const c of demos){
      const info=browserInfo(p,c.assetId!)!,at=Math.max(w.start,c.start);
      const markers=info.markers.map(m=>({type:m.type,at:toTimeline(c,m.t)}))
        .filter(m=>m.at>=at && m.at<Math.min(w.end,endOf(c)));
      if(!info.baked && (!info.moves || p.cursorStyle?.visible===false))
        note("pointerMissing",at,"No visible pointer from the recording metadata. Check the picture or add an editable highlight.",c.id);
      if(info.baked && info.moves)
        note("pointerBaked",at,"Pointer is baked in. Check for duplicate highlights before adding overlays.",c.id);
      const click=markers.findLast(m=>m.type==="down");
      if(click && !markers.some(m=>m.type==="result" && m.at>click.at))
        note("resultUnmarked",click.at,"No later result marker in this step and review window. Check the actual result or opened download.",c.id);
      const zooms=pieces.filter(z=>z.clip.id===c.id && z.start<w.end && z.end>w.start);
      for(const z of zooms)if(z.zoom.level>2.5)
        note("tightZoom",Math.max(w.start,z.start),"Above 2.5×. Check edge controls, lost context and pixelation.",c.id,z.zoom.id);
      const asset=p.assets.find(a=>a.id===c.assetId);
      if(click && asset?.width && asset.width>p.canvas.width*1.5 &&
        !zooms.some(z=>z.start<=click.at && z.end>click.at))
        note("smallControls",click.at,"Downscaled screen without focus at this click. Check control text at delivery size.",c.id);
    }
    if(sound.length){
      const last=Math.max(...sound.map(endOf));
      if(Math.min(duration(p),w.end)-last>=5e6)note("silentTail",last,"Audio ends at least 5 s before the picture. Confirm this pause is intended.");
    }
  }
  const words=timelineTranscript(p).filter(v=>v.start<w.end && v.end>w.start);
  const spoken=new Set(words.map(v=>v.clipId));
  const voice=new Set(words.map(v=>v.assetId));
  for(const c of sound){
    const a=p.assets.find(v=>v.id===c.assetId)!;
    const role=laneRole(p.tracks.find(t=>t.id===c.trackId)!);
    const at=Math.max(w.start,c.start);
    if(role==="music" || a.processed?.stem==="music")
      note("music",at,"Music is routed into the mix. Check the brief and audition under speech.",c.id);
    if((spoken.has(c.id)||role==="voice"||a.processed?.stem==="voice") && Math.abs((c.speed??1)-1)>.05)
      note("speechRate",at,`Playing at ${c.speed}×. Check delivery and sync before changing duration.`,c.id);
    const candidates=p.assets.filter(v=>v.processed?.sourceId===a.id && v.processed.stem==="voice");
    if(candidates.length){
      const duplicate=sound.find(v=>candidates.some(b=>b.id===v.assetId) && v.start<endOf(c) && endOf(v)>c.start);
      if(duplicate) note("doubleVoice",at,"Original and processed voice overlap. Check for doubling.",c.id,duplicate.id);
      else if (!c.denoise?.enabled) note("originalActive",at,"Original audio is active. Compare available treatments before applying one.",c.id,...candidates.slice(0,4).map(b=>b.id));
    }
    if(a.processed?.stem==="voice" && c.linkId){
      const pic=clips.find(v=>v.linkId===c.linkId && v.assetId===a.processed?.sourceId);
      if(pic && (Math.abs((c.start-pic.start)*(pic.speed??1)+pic.in-c.in)>40000 || (c.speed??1)!==(pic.speed??1)))
        note("linkedSync",at,"Linked voice and picture have different source timing.",pic.id,c.id);
    }
  }

  const caps=p.captionsEnabled!==false?(p.captions??[]).filter(c=>c.start<w.end && c.start+c.duration>w.start).sort((a,b)=>a.start-b.start):[];
  const byId=new Map<string,typeof words>();
  for(const v of words){
    const row=byId.get(v.id)??[];
    row.push(v);byId.set(v.id,row);
  }
  // A manual wording or timing edit drops wordIds. Match only unique phrases.
  const token=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
  const tokens=words.map(v=>token(v.text));
  const starts=new Map<string,number[]>();
  tokens.forEach((t,i)=>{const list=starts.get(t)??[];list.push(i);starts.set(t,list);});
  let previous:typeof caps[number]|undefined;
  for(const c of caps){
    if(previous && c.start<previous.start+previous.duration)
      note("captionOverlap",c.start,"Two caption cues overlap.",previous.id,c.id);
    if(!previous||previous.start+previous.duration<c.start+c.duration)previous=c;
    const anchors=c.wordIds?.flatMap(id=>byId.get(id)??[]).filter(v=>!c.instanceId||c.instanceId===v.instanceId)??[];
    if(!anchors.length && !c.wordIds){
      const phrase=c.text.trim().split(/\s+/).map(token).filter(Boolean);
      if(phrase.length>1){
        const matches=(starts.get(phrase[0])??[]).filter(i=>phrase.every((t,j)=>tokens[i+j]===t &&
          words[i+j].clipId===words[i].clipId && (!c.assetId||c.assetId===words[i].assetId)));
        if(matches.length===1)anchors.push(words[matches[0]]);
      }
    }
    if(anchors.length && c.start>=w.start){
      const delta=c.start-Math.min(...anchors.map(v=>v.start));
      if(Math.abs(delta)>250000) note("captionTiming",c.start,`Cue starts ${Math.round(delta/1000)} ms relative to its first word. Check intentional lead or lag.`,c.id);
    }else if(words.length && !words.some(v=>v.start<c.start+c.duration+150000 && v.end>c.start-150000))
      note("captionGap",c.start,"No nearby audible transcript words. Verify this cue.",c.id);
  }
  const shots=clips.filter(c=>c.sourceStream!=="audio" && !p.tracks.find(t=>t.id===c.trackId)?.hidden &&
    (c.motionId || p.assets.some(a=>a.id===c.assetId&&a.kind!=="audio")));
  const seen=new Map<string,string>();
  const review=[];
  for(const c of shots){
    const start=Math.max(c.start,w.start),end=Math.min(endOf(c),w.end);
    const key=JSON.stringify([c.assetId,c.motionId,c.in,c.duration,c.speed??1]);
    const prior=seen.get(key);
    if(prior)note("repeat",start,"Same source span used again. Check motif versus repetition.",prior,c.id);
    seen.set(key,c.id);
    if(c.needsSync?.length) note("graphicTiming",start,"A cut crossed this graphic. Verify cue timing.",c.id);
    const masks=[...(c.masks??[]),...(c.effects??[]).flatMap(e=>e.masks??[])];
    for(const m of masks){
      const source=m.source;
      if(source.kind!=="file")continue;
      const a=p.assets.find(v=>v.id===source.assetId);
      if(!a || (a.cutoutFor && a.cutoutFor!==c.assetId) ||
        (a.kind==="video" && a.duration+50000<c.in+c.duration*(c.speed??1)))
        note("matteSource",start,"Mask source differs or ends early. Inspect the silhouette.",c.id,m.id);
      if(a?.cutoutFor && (m.mode==="cut" && c.masks?.includes(m) || Math.abs(m.grow)>.2))
        note("matteEdge",start,"Check inverted person selection or strong edge adjustment.",c.id,m.id);
    }
    for(const e of c.effects??[]){
      const path=e.keys?.filter(k=>typeof k.params.cx==="number"&&typeof k.params.cy==="number");
      if(!path?.length)continue;
      for(let i=1;i<path.length;i++){
        const a=path[i-1],b=path[i];
        const d=Math.hypot(Number(b.params.cx)-Number(a.params.cx),Number(b.params.cy)-Number(a.params.cy));
        const at=c.start+Math.round((b.at-c.in)/(c.speed??1));
        if(at>=start && at<end && b.at-a.at<=300000 && d>.16){
          note("trackJump",at,"Large tracked-centre step. Check loss of target or intentional move.",c.id,e.id);break;
        }
      }
    }
    if(!c.motionId && !masks.length && (spoken.has(c.id)||(c.assetId&&voice.has(c.assetId))))continue;
    if(review.length<16)review.push({id:c.id,start,end,name:c.name,maskCount:masks.length,
      captionIds:caps.filter(v=>v.start<end&&v.start+v.duration>start).slice(0,4).map(v=>v.id),
      narration:words.filter(v=>v.start<end && v.end>start).slice(0,20).map(v=>v.text).join(" ").slice(0,240)});
  }
  const holds=shots.map(c=>c.duration).sort((a,b)=>a-b);
  return {duration:duration(p),shots:shots.length,medianClipUs:holds[Math.floor(holds.length/2)]??null,
    audibleClips:sound.length,transcriptWords:words.length,captions:caps.length,
    findings:notes.sort((a,b)=>a.at-b.at).slice(0,60),omitted:Math.max(0,notes.length-60),
    inspect:review, guidance:"Compare up to 16 inserts with narration and actual frames. Inspect caption coverage, mask edges and tracking in motion. Narrow the window for more."};
}

export const WIDTH=128, HEIGHT=72, SAMPLE_FPS=8;
const frameSize=WIDTH*HEIGHT*3;
export function scanPicture(data:Uint8Array,start:number,region?:Rect) {
  const n=data.length/frameSize;
  if(!Number.isInteger(n)||!n)throw Error("No complete video samples");
  const area=region??{x:0,y:0,width:1,height:1};
  const left=Math.floor(area.x*WIDTH),top=Math.floor(area.y*HEIGHT);
  const right=Math.min(WIDTH,Math.ceil((area.x+area.width)*WIDTH)),bottom=Math.min(HEIGHT,Math.ceil((area.y+area.height)*HEIGHT));
  const intervals:{kind:string;start:number;end:number}[]=[];
  const changes:{at:number;shift:number;castShift:number|null}[]=[];
  const warnings=new Set<string>();
  const at=(i:number)=>start+Math.round(i*1e6/SAMPLE_FPS);
  let panelMean=0,flat=-1,still=-1,black=-1,prev:ReturnType<typeof pictureStats>|undefined;
  let brightness=0,variation=0;
  for(let i=0;i<n;i++){
    const frame=data.subarray(i*frameSize,(i+1)*frameSize);
    const stats=pictureStats(frame,WIDTH);
    for(const f of flags(stats)) warnings.add(f);
    brightness+=stats.median;
    if(region){
      // A sustained flat panel is a prompt to inspect a chart or loading state.
      // It cannot identify a successful download or read text.
      let sum=0,squares=0;
      const count=(right-left)*(bottom-top);
      for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
        const j=3*(y*WIDTH+x),v=(frame[j]+2*frame[j+1]+frame[j+2])/4;
        sum+=v;squares+=v*v;
      }
      const mean=sum/count, uniform=count>=16 && squares/count-mean**2<16;
      if(flat>=0 && (!uniform || Math.abs(mean-panelMean)>=8)){
        if(i-flat>=SAMPLE_FPS)intervals.push({kind:"lowDetailRegion",start:at(flat),end:at(i)});
        flat=-1;
      }
      if(uniform && flat<0){flat=i;panelMean=mean;}
    }
    if(prev){
      const shift=Math.abs(stats.median-prev.median);
      const cast=(s:typeof stats)=>s.neutral?s.neutral[0]-s.neutral[2]:null;
      const a=cast(prev),b=cast(stats);
      const castShift=a===null||b===null?null:Math.round(b-a);
      if(shift>=48||Math.abs(castShift??0)>=18) changes.push({at:at(i),shift,castShift});
      let sum=0;
      for(let y=top;y<bottom;y++)for(let j=3*(y*WIDTH+left);j<3*(y*WIDTH+right);j++)
        sum+=Math.abs(frame[j]-data[(i-1)*frameSize+j]);
      const delta=sum/(3*(right-left)*(bottom-top));
      variation+=delta;
      if(delta<.9){if(still<0)still=i-1;}
      else if(still>=0){
        if(i-still>=4)intervals.push({kind:"nearStill",start:at(still),end:at(i)});
        still=-1;
      }
    }
    if(stats.black>.99){if(black<0)black=i;}
    else if(black>=0){
      if(i-black>=2)intervals.push({kind:"black",start:at(black),end:at(i)});
      black=-1;
    }
    prev=stats;
  }
  if(flat>=0&&n-flat>=SAMPLE_FPS)intervals.push({kind:"lowDetailRegion",start:at(flat),end:at(n)});
  if(still>=0&&n-still>=4)intervals.push({kind:"nearStill",start:at(still),end:at(n)});
  if(black>=0&&n-black>=2)intervals.push({kind:"black",start:at(black),end:at(n)});
  return {samples:n,meanMedianLuma:Math.round(brightness/n),meanFrameDelta:n>1?Math.round(100*variation/(n-1))/100:null,
    intervals,colourSteps:changes.slice(0,10),warnings:[...warnings]};
}

// Compare 20 ms level envelopes, ignoring absolute gain. Only a distinctive
// peak is useful. Repeated beats or silence can yield ambiguous offsets.
export function estimateDelay(reference:number[],mix:number[]) {
  const n=Math.min(reference.length,mix.length);
  if(n<50)return null;
  const radius=Math.min(20,Math.floor(n/4));
  const scores=[];
  for(let lag=-radius;lag<=radius;lag++){
    let a=0,b=0,aa=0,ab=0,bb=0;
    for(let i=radius;i<n-radius;i++){
      const x=Math.max(-65,reference[i]),y=Math.max(-65,mix[i+lag]);
      a+=x;b+=y;aa+=x*x;ab+=x*y;bb+=y*y;
    }
    const m=n-2*radius,va=aa-a*a/m,vb=bb-b*b/m;
    if(va<m*4||vb<m*4)continue;
    scores.push({lag,r:(ab-a*b/m)/Math.sqrt(va*vb)});
  }
  const best=scores.sort((a,b)=>b.r-a.r)[0];
  if(!best||best.r<.7||scores.some(s=>Math.abs(s.lag-best.lag)>2 && s.r>best.r-.07))return null;
  return {delayMs:best.lag*20,correlation:Math.round(best.r*100)/100};
}

// Test for a known, aligned bed. The coefficient measures shared waveform,
// not musical style or whether the listener will notice the music.
export function bedMatch(bed:Float32Array,mix:Float32Array){
  const n=Math.min(bed.length,mix.length);
  if(n<4000)return null;
  let best=0;
  for(let delay=-8;delay<=8;delay++){
    let aa=0,bb=0,ab=0;
    for(let i=8;i<n-8;i++){
      const a=bed[i],b=mix[i+delay];aa+=a*a;bb+=b*b;ab+=a*b;
    }
    if(aa/n<1e-9||bb/n<1e-9)return null;
    best=Math.max(best,Math.abs(ab/Math.sqrt(aa*bb)));
  }
  return Math.round(best*1000)/1000;
}
