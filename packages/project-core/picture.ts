import type { BatchableCommand, Clip, Project } from "./index";

// SDR display-referred statistics. Percentages are pixel shares, never confidence scores.
const round=(n:number)=>Math.round(n*1000)/1000;
const bound=(x:number,a:number,b:number)=>Math.max(a,Math.min(b,x));
export function pictureStats(rgb:Uint8Array,width:number) {
  const n=rgb.length/3;
  if (!n || !Number.isInteger(width) || width<3 || n%width) throw Error("Incomplete RGB frame");
  const hist=new Uint32Array(256),y=new Uint8Array(n);
  let dark=0,bright=0,skin=0,skinLight=0,xsum=0,ysum=0,neutral=0,r=0,g=0,b=0,noise=0,flat=0,edges=0;
  for(let i=0;i<n;i++) {
    const R=rgb[i*3],G=rgb[i*3+1],B=rgb[i*3+2],Y=Math.round(.213*R+.715*G+.072*B);
    y[i]=Y; hist[Y]++;
    if(Y<=5) dark++;
    if(Math.max(R,G,B)>=251) bright++;
    if(Y>50 && Y<235 && R>G && R>B && R-B>16 && R-G>6 && G>B-12 && R-G<87){
      skin++;skinLight+=Y;xsum+=i%width+.5;ysum+=Math.floor(i/width)+.5;
    }
    // Prefer diffuse, low-chroma highlights. Avoid guessing a white from saturated light.
    if(Y>105 && Y<237 && Math.max(R,G,B)-Math.min(R,G,B)<Y*.25){
      neutral++; r+=R;g+=G;b+=B;
    }
  }
  for(let i=width;i<n-width;i++){
    if(i%width===0 || i%width===width-1) continue;
    const a=y[i-1],b=y[i+1],c=y[i-width],d=y[i+width];
    if(Math.abs(a-b)+Math.abs(c-d)>46) edges++;
    if(Math.max(a,b,c,d)-Math.min(a,b,c,d)<20){
      noise+=Math.abs(y[i]-(a+b+c+d)/4);flat++;
    }
  }
  function pct(f:number) {
    let c=0;
    for(let i=0;i<256;i++) if((c+=hist[i])>=f*n)return i;
    return 255;
  }
  return {low:pct(.05),median:pct(.5),high:pct(.95),black:round(dark/n),clippedChannel:round(bright/n),
    neutral:neutral>n*.025?[r,g,b].map(v=>round(v/neutral)):null,
    skin:skin>n*.015?{share:round(skin/n),luma:round(skinLight/skin),x:round(xsum/skin/width),y:round(ysum/skin/(n/width))}:null,
    flatVariation:flat>n*.05?round(noise/flat):null,edgeShare:round(edges/n)};
}
export type Stats=ReturnType<typeof pictureStats>;

export function flags(s:Stats) {
  const warnings:string[]=[];
  if(s.high<=10) warnings.push("near-black frame");
  if(s.black>.06) warnings.push("deep blacks");
  if(s.clippedChannel>.035) warnings.push("channel clipping");
  if(s.high<145 && s.median<75) warnings.push("dark exposure");
  if(s.high-s.low<22) warnings.push("low tonal range");
  if((s.flatVariation??0)>4) warnings.push("flat areas may contain noise");
  return warnings;
}

export function whiteBalance(s:Stats,strength:number) {
  const [r,g,b]=s.neutral??[1,1,1];
  const cast=bound(Math.log2(b/r)/2,-.16,.16);
  const tint=bound(Math.log2(g/Math.sqrt(r*b)),-.12,.12);
  const exposure=s.high<10 ? 0 : bound(Math.log2(205/s.high),-.22,.65);
  return {temperature:round(cast),tint:round(tint),exposure:round(exposure),
    shadows:s.low<24 && s.median<90 ? .13 : 0,highlights:s.clippedChannel>.02?-.18:0,strength};
}

// Keep skin-like colours closer to the input hue. This is not a face detector.
export const portraitShader=`uniform float exposure; // @param -3..3 = 0
uniform float temperature; // @param -1..1 = 0
uniform float tint; // @param -1..1 = 0
uniform float shadows; // @param -1..1 = 0
uniform float highlights; // @param -1..1 = 0
uniform float protection; // @param 0..1 = 0.45
uniform float strength; // @param 0..1 = 1
uniform float saturation; // @param 0..2 = 1
vec4 effect(vec2 uv){
 vec4 p=texture(image,uv);
 vec3 src=p.rgb;
 float skin=smoothstep(.025,.10,src.r-src.b)*smoothstep(.01,.07,src.r-src.g)*(1.-smoothstep(.26,.40,src.r-src.g))*smoothstep(-.06,.015,src.g-src.b);
 vec3 c=src*exp2(vec3(temperature,-tint,-temperature)+exposure);
 vec3 weights=vec3(.213,.715,.072);
 float y=clamp(dot(c,weights),0.,1.);
 c=mix(vec3(y),c,saturation);
 c=mix(c,src+vec3(y-dot(src,weights)),skin*protection);
 c+=mix(shadows,highlights,y)*y*(1.-y);
 vec3 d=max(c-.92,0.);
 c=min(c,.92)+d/(1.+d/.08);
 return vec4(mix(src,clamp(c,0.,1.),strength),p.a);
}`;

export const detailShader=`uniform float denoise; // @param 0..1 = 0
uniform float sharpen; // @param 0..1 = 0
vec4 effect(vec2 uv){
 vec4 p=texture(image,uv);
 vec3 sum=vec3(0.),avg=vec3(0.);
 float w=0.;
 int radius=denoise>.75?2:1;
 for(int j=-radius;j<=radius;j++) for(int i=-radius;i<=radius;i++){
  vec3 q=texture(image,clamp(uv+vec2(float(i),float(j))/resolution,0.,1.)).rgb;
  vec3 d=p.rgb-q;
  float k=1./(1.+dot(d,d)*mix(55.,24.,smoothstep(.75,1.,denoise))+.08*float(i*i+j*j));
  sum+=k*q;w+=k;if(abs(i)<=1&&abs(j)<=1)avg+=q/9.;
 }
 vec3 base=mix(p.rgb,sum/w,denoise);
 vec3 delta=base-avg;
 float edge=smoothstep(.018,.09,length(delta));
 return vec4(clamp(base+sharpen*edge*clamp(delta,-.055,.055),0.,1.),p.a);
}`;

export function replaceLook(p:Project,c:Clip,code:string,params:Record<string,number>):BatchableCommand {
  const prior=c.effects?.find(e=>e.code===code && !e.gradeId);
  if(prior){
    if(prior.keys?.length || p.clips.some(v=>v!==c && v.effects?.some(e=>e.id===prior.id)))
      throw Error("Adjust the shared or animated effect explicitly");
    return {type:"effectUpdate",id:prior.id,value:{params}};
  }
  const asset=p.assets.find(a=>a.id===c.assetId)!;
  return {type:"effectAdd",clipId:c.id,effect:{type:"custom",code,params,from:0,to:asset.duration}};
}
