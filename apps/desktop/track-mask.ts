import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Command, Rect } from "../../packages/project-core";
import { binary, type ProjectStore } from "../../packages/project-core/store";

const W=192,H=108, step=100000;
const capture=promisify(execFile);
const trackCode=`uniform float cx; // @param 0..1 = 0.5
uniform float cy; // @param 0..1 = 0.5
uniform float width; // @param 0.01..1 = 0.2
uniform float height; // @param 0.01..1 = 0.2
uniform float feather; // @param 0.001..0.8 = 0.15
uniform float amount; // @param 0..1 = 0.55
vec4 effect(vec2 uv) {
  vec4 p=texture(image,uv);
  float d=length(2.*(uv-vec2(cx,cy))/vec2(width,height));
  float outer=smoothstep(1.-feather,1.,d);
`;
const endings={
  blur:`if(outer>=1.)return p;
   vec3 q=vec3(0.);
   for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++)
     q+=texture(image,clamp(uv+vec2(float(i),float(j))*amount*4./resolution,0.,1.)).rgb;
   return vec4(mix(q/25.,p.rgb,outer),p.a);}`,
  focus:"return vec4(p.rgb*(1.-amount*outer),p.a);}",
  keep:"return vec4(p.rgb,p.a*(1.-outer));}",
  pixelate:"vec2 s=vec2(1.+amount*35.)/resolution; vec3 q=texture(image,(floor(uv/s)+.5)*s).rgb; return vec4(mix(q,p.rgb,outer),p.a);}",
};

// Follow a small textured patch. An immutable reference reduces drift. Refuse
// low-contrast seeds and large appearance changes instead of inventing a path.
export function trackCentres(raw:Uint8Array,box:Rect,from:number,interval=step) {
  const rx=Math.min(14,Math.floor(box.width*W*.45)),ry=Math.min(14,Math.floor(box.height*H*.45));
  let x=Math.round((box.x+box.width/2)*W),y=Math.round((box.y+box.height/2)*H);
  if(rx<3||ry<3||x<rx||x>=W-rx||y<ry||y>=H-ry||!raw.length||raw.length%(W*H)) throw Error("Choose a larger textured box inside the picture");
  const offsets:number[]=[];
  for(let j=-ry;j<=ry;j+=2) for(let i=-rx;i<=rx;i+=2) offsets.push(j*W+i);
  const template=offsets.map(k=>raw[y*W+x+k]);
  const mean=template.reduce((a,b)=>a+b,0)/template.length;
  if(template.reduce((a,b)=>a+(b-mean)**2,0)<64*template.length) throw Error("Track a higher contrast detail");
  const keys=[];
  for(let n=0;n<raw.length/(W*H);n++) {
    let bx=x,by=y;
    if(n) {
      const search=(dx:number,dy:number,exclude=false)=>{
        let score=Infinity,tx=x,ty=y;
        for(let j=Math.max(ry,y-dy);j<=Math.min(H-ry-1,y+dy);j++)
          for(let i=Math.max(rx,x-dx);i<=Math.min(W-rx-1,x+dx);i++){
            if(exclude && Math.abs(i-bx)<=rx && Math.abs(j-by)<=ry) continue;
            const base=n*W*H+j*W+i;
            let cost=(Math.abs(i-x)+Math.abs(j-y))*.12*offsets.length;
            for(let k=0;k<offsets.length && cost<score;k++)
              cost+=Math.abs(raw[base+offsets[k]]-template[k]);
            if(cost<score){score=cost;tx=i;ty=j;}
          }
        return {cost:score/offsets.length,x:tx,y:ty};
      };
      let hit=search(13,9);
      if(hit.cost>25){
        hit=search(36,22);
        bx=hit.x;by=hit.y;
        if(hit.cost>40 || search(36,22,true).cost<hit.cost+4)
          throw Error("Lost or ambiguous target near source "+Math.round(from+n*interval)+" µs. Shorten the range or choose a distinct detail.");
      }
      x=hit.x;y=hit.y;
    }
    keys.push({at:Math.round(from+n*interval),params:{cx:x/W,cy:y/H}});
  }
  return keys;
}

type TrackRequest={clipId:string; box:Rect; mode:keyof typeof endings|"follow"|"stabilize"; followId?:string; from?:number; to?:number; amount?:number; feather?:number};
export async function trackMask(store:ProjectStore,revision:number,req:TrackRequest):Promise<Command>{
  const p=store.project, c=p?.clips.find(v=>v.id===req.clipId), a=p?.assets.find(v=>v.id===c?.assetId);
  if(!p||p.revision!==revision||!c||a?.kind!=="video"||c.sourceStream==="audio"||a.hdr)
    throw Error("Select a current SDR video clip");
  const b=req.box;
  if((!Object.hasOwn(endings,req.mode)&&req.mode!=="follow"&&req.mode!=="stabilize")||!b||![b.x,b.y,b.width,b.height].every(Number.isFinite) ||
     b.x<0||b.y<0||b.width<=0||b.height<=0||b.x+b.width>1||b.y+b.height>1)
    throw Error("Choose focus, blur, pixelate, follow, stabilize or keep and a normalized source box");
  const end=c.in+Math.round(c.duration*(c.speed??1));
  const from=req.from??c.in,to=req.to??end;
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<c.in||to>end||to-from<2*step||to-from>10000000)
    throw Error("Track a 0.2–10 second source range within the clip");
  // Match the output cadence on short shots so the final fraction of a second
  // does not freeze. Bound the number of generated editable keys.
  const fps=req.mode==="stabilize"?p.canvas.fps:Math.min(Math.max(10,p.canvas.fps),Math.floor(200e6/(to-from)));
  if(Math.ceil((to-from)*fps/1e6)>200) throw Error("Shorten the range to 200 stabilization samples");
  if(req.amount!==undefined&&(!Number.isFinite(req.amount)||req.amount<0||req.amount>1)) throw Error("Choose amount 0 to 1");
  const file=await store.assetPath(a.id);
  const {stdout}=await capture(binary("ffmpeg"),["-v","error","-nostdin","-threads","2","-filter_threads","1",
    "-ss",String(from/1e6),"-i",file,"-t",String((to-from)/1e6),"-an","-vf",`fps=${fps}:round=up,scale=192:108:flags=area`,
    "-pix_fmt","gray","-threads","1","-f","rawvideo","pipe:1"],{encoding:"buffer",timeout:30000,maxBuffer:4300000});
  if(store.project?.id!==p.id||store.project.revision!==revision) throw Error("Refresh the changed timeline before tracking");
  if (stdout.length/(W*H)<Math.max(2,Math.floor((to-from)*fps/1e6))) throw Error("Tracking did not cover the requested range");
  const path=trackCentres(stdout,b,from,1e6/fps).filter(k=>k.at<to);
  const keys=req.mode==="stabilize"?path:smoothTrack(path);
  if(req.mode==="stabilize"){
    if(c.effects?.some(e=>e.code===stableCode)) throw Error("Adjust or remove existing stabilization first");
    const offsets=stabilizer(keys);
    return {type:"effectAdd",clipId:c.id,effect:{type:"custom",from,to,code:stableCode,
      params:{amount:req.amount??1,margin:offsets.margin},keys:offsets.keys}};
  }
  if(req.mode==="follow"){
    const layer=p.clips.find(v=>v.id===req.followId);
    const start=c.start+Math.round((from-c.in)/(c.speed??1));
    const duration=Math.round((to-from)/(c.speed??1));
    if(!layer||p.assets.find(v=>v.id===layer.assetId)?.kind!=="image"||layer.trackId===c.trackId||
      layer.start!==start||layer.duration!==duration||(layer.speed??1)!==1||layer.effects?.some(e=>e.type==="slide"))
      throw Error("Align an image overlay to exactly the tracked interval without slide or speed effects");
    if(c.crop||c.rect.width!==1||c.rect.height!==1||p.layoutStyle?.padding!==0||
      Math.abs((a.width??0)*p.canvas.height/(a.height??1)/p.canvas.width-1)>.01||
      c.effects?.some(e=>["zoom","slide","crop"].includes(e.type)||e.code===stableCode))
      throw Error("Track a full-canvas source with matching aspect, zero padding and no transforms");
    const origin=keys[0].params;
    return {type:"effectAdd",clipId:layer.id,effect:{type:"slide",from:layer.in,to:layer.in+duration,
      params:{x:0,y:0},keys:keys.map(k=>({at:layer.in+Math.round((k.at-from)/(c.speed??1)),
        params:{x:k.params.cx-origin.cx,y:k.params.cy-origin.cy}}))}};
  }
  const code=trackCode+endings[req.mode];
  const params={width:b.width,height:b.height,feather:req.feather??.15,amount:req.amount??.55};
  const prior=c.effects?.find(e=>e.code===code&&e.from===from&&e.to===to);
  if(prior){
    if(p.clips.some(v=>v!==c&&v.effects?.some(e=>e.id===prior.id))) throw Error("This mask is shared by split clips");
    return {type:"effectUpdate",id:prior.id,value:{keys,params}};
  }
  return {type:"effectAdd",clipId:c.id,effect:{type:"custom",code,from,to,params,keys}};
}

// Reduce one-pixel quantization noise without shifting the starting offset,
// final position or a discontinuous reacquisition.
export function smoothTrack(path:ReturnType<typeof trackCentres>){
  return path.map((key,i)=>{
    if(!i||i===path.length-1) return key;
    function smooth(k:"cx"|"cy"){
      const a=path[i-1].params[k],b=key.params[k],c=path[i+1].params[k];
      return Math.max(Math.abs(a-b),Math.abs(b-c))>.06?b:(a+2*b+c)/4;
    }
    return {at:key.at,params:{cx:smooth("cx"),cy:smooth("cy")}};
  });
}

const stableCode=`uniform float dx; // @param -0.15..0.15 = 0
uniform float dy; // @param -0.15..0.15 = 0
uniform float margin; // @param 0..0.15 = 0.05
uniform float amount; // @param 0..1 = 1
vec4 effect(vec2 uv){
 return texture(image,(uv-.5)*(1.-2.*margin*amount)+.5+vec2(dx,dy)*amount);
}`;

// Retain intentional slow camera motion. Use one fixed overscan for the shot to prevent breathing.
export function stabilizer(path:ReturnType<typeof trackCentres>){
  let margin=0;
  const keys=path.map(({at,params},i)=>{
    const nearby=path.slice(Math.max(0,i-3),i+4);
    const residual=(k:"cx"|"cy")=>params[k]-nearby.reduce((s,v)=>s+v.params[k],0)/nearby.length;
    const dx=residual("cx"),dy=residual("cy");
    margin=Math.max(margin,Math.abs(dx),Math.abs(dy));
    return {at,params:{dx,dy}};
  });
  if(margin>.12) throw Error("Excessive shake or subject movement. Track a stationary background feature.");
  return {keys,margin};
}
