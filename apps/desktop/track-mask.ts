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
  focus:"return vec4(p.rgb*(1.-amount*outer),p.a);}",
  keep:"return vec4(p.rgb,p.a*(1.-outer));}",
  pixelate:"vec2 s=vec2(1.+amount*35.)/resolution; vec3 q=texture(image,(floor(uv/s)+.5)*s).rgb; return vec4(mix(q,p.rgb,outer),p.a);}",
};

// Follow a small textured patch. An immutable reference reduces drift. Refuse
// low-contrast seeds and large appearance changes instead of inventing a path.
export function trackCentres(raw:Uint8Array,box:Rect,from:number) {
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
    let best=Infinity,bx=x,by=y;
    if(n) {
      for(let j=Math.max(ry,y-9);j<=Math.min(H-ry-1,y+9);j++)
        for(let i=Math.max(rx,x-13);i<=Math.min(W-rx-1,x+13);i++){
          const base=n*W*H+j*W+i;
          let cost=(Math.abs(i-x)+Math.abs(j-y))*.12*offsets.length;
          for(let k=0;k<offsets.length && cost<best;k++)
            cost+=Math.abs(raw[base+offsets[k]]-template[k]);
          if(cost<best){best=cost;bx=i;by=j;}
        }
      if(best>40*offsets.length) throw Error("Lost the target near source "+(from+n*step)+" µs. Shorten the range or choose a distinct detail.");
      x=bx;y=by;
    }
    keys.push({at:from+n*step,params:{cx:x/W,cy:y/H}});
  }
  return keys;
}

type TrackRequest={clipId:string; box:Rect; mode:keyof typeof endings; from?:number; to?:number; amount?:number; feather?:number};
export async function trackMask(store:ProjectStore,revision:number,req:TrackRequest):Promise<Command>{
  const p=store.project, c=p?.clips.find(v=>v.id===req.clipId), a=p?.assets.find(v=>v.id===c?.assetId);
  if(!p||p.revision!==revision||!c||a?.kind!=="video"||c.sourceStream==="audio"||a.hdr)
    throw Error("Select a current SDR video clip");
  const b=req.box;
  if(!Object.hasOwn(endings,req.mode)||!b||![b.x,b.y,b.width,b.height].every(Number.isFinite) ||
     b.x<0||b.y<0||b.width<=0||b.height<=0||b.x+b.width>1||b.y+b.height>1)
    throw Error("Choose focus, pixelate or keep and a normalized source box");
  const end=c.in+Math.round(c.duration*(c.speed??1));
  const from=req.from??c.in,to=req.to??end;
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<c.in||to>end||to-from<2*step||to-from>10000000)
    throw Error("Track a 0.2–10 second source range within the clip");
  const file=await store.assetPath(a.id);
  const {stdout}=await capture(binary("ffmpeg"),["-v","error","-nostdin","-threads","2","-filter_threads","1",
    "-ss",String(from/1e6),"-i",file,"-t",String((to-from)/1e6),"-an","-vf","fps=10:round=up,scale=192:108:flags=area",
    "-pix_fmt","gray","-threads","1","-f","rawvideo","pipe:1"],{encoding:"buffer",timeout:30000,maxBuffer:2300000});
  if(store.project?.id!==p.id||store.project.revision!==revision) throw Error("Refresh the changed timeline before tracking");
  if (stdout.length/(W*H)<Math.floor((to-from)/step)) throw Error("Tracking did not cover the requested range");
  const keys=trackCentres(stdout,b,from);
  const code=trackCode+endings[req.mode];
  const params={width:b.width,height:b.height,feather:req.feather??.15,amount:req.amount??.55};
  const prior=c.effects?.find(e=>e.code===code&&e.from===from&&e.to===to);
  if(prior){
    if(p.clips.some(v=>v!==c&&v.effects?.some(e=>e.id===prior.id))) throw Error("This mask is shared by split clips");
    return {type:"effectUpdate",id:prior.id,value:{keys,params}};
  }
  return {type:"effectAdd",clipId:c.id,effect:{type:"custom",code,from,to,params,keys}};
}
