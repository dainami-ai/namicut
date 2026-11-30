import { isolateMotionFrames, motionConnections } from "./isolation";
import { BrowserWindow } from "electron";
import { frameDocument } from "./index";
import { packageAsset } from "./source-package";
import { mediaResponse } from "../project-core/media-response";
import { binary, run } from "../project-core/store";
import { ticks, uid, type Motion } from "../project-core/index";
import {createHash} from "node:crypto";

// Preparation is deterministic for a pinned document. Cache only successful
// schedules, bounded to this process; source/variables/runtime changes miss.
const prepared=new Map<string,NonNullable<Motion["media"]>>();

export async function prepareCompositionMedia(m:Motion, root:string):Promise<Motion> {
  if(!m.package || !/<(?:video|audio)\b/i.test(m.source)) return m;
  const doc=frameDocument({...m,media:undefined});
  const key=createHash("sha256").update(JSON.stringify([root,doc,m.package.files])).digest("hex");
  const cached=prepared.get(key);
  if(cached)return {...m,media:structuredClone(cached)};
  const win=new BrowserWindow({show:false,width:32,height:32,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false,partition:`prepare-${uid()}`}});
  isolateMotionFrames(win.webContents);
  win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
  win.webContents.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  let preparationPage="";
  win.webContents.session.protocol.handle("nami-motion",async request=>{
    try {const u=new URL(request.url);if(u.hostname==="prepare")return new Response(preparationPage,{headers:{"content-type":"text/html; charset=utf-8","Connection-Allowlist":motionConnections(`nami-motion://asset/${m.package!.id}/`)}});if(u.hostname!=="asset")throw new Error("Unknown resource");const [id,...parts]=u.pathname.slice(1).split("/").map(decodeURIComponent);
      return await mediaResponse(await packageAsset(root,[m.package!],id,parts.join("/")),request);
    }catch{return new Response(null,{status:404});}
  });
  try {
    const shell=`<!doctype html><meta charset="utf-8"><iframe sandbox="allow-scripts"></iframe><script>const f=document.querySelector('iframe');window.result=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Component media preparation timed out')),15000);window.addEventListener('message',e=>{if(e.source!==f.contentWindow)return;if(e.data.kind==='nami:ready')f.contentWindow.postMessage({kind:'nami:inspect-media'},'*');if(e.data.kind==='nami:media'){clearTimeout(timer);resolve(e.data.media)}if(e.data.kind==='nami:motion-error'){clearTimeout(timer);reject(Error(e.data.message))}})});f.srcdoc=${JSON.stringify(doc).replace(/</g,"\\u003c")};</script>`;
    preparationPage=shell;
    await win.loadURL("nami-motion://prepare/index.html");
    const rows:any[]=await win.webContents.executeJavaScript("window.result");
    if(!Array.isArray(rows)||rows.length>100)throw new Error("Unsupported component media count");
    const media:NonNullable<Motion["media"]>=[];
    for(const [i,row] of rows.entries()){
      const u=new URL(row.src),[id,...parts]=u.pathname.slice(1).split("/").map(decodeURIComponent),relative=parts.join("/");
      if(u.protocol!=="nami-motion:"||u.hostname!=="asset"||id!==m.package.id)throw new Error("Component selected unpinned media. Add the file to its declared dependencies.");
      for(const k of ["start","in","duration","rate","volume","fadeIn","fadeOut","fadeOffset","fadeDuration"])if(!Number.isFinite(row[k])||row[k]<0)throw new Error(`Invalid embedded media ${k}`);
      if(row.rate<.25||row.rate>4||row.volume>1)throw new Error("Embedded media rate/volume outside supported range");
      const file=await packageAsset(root,[m.package],id,relative);
      const probe=JSON.parse(await run(binary("ffprobe"),["-v","error","-show_streams","-of","json",file]));
      media.push({id:`${i}-${row.id}`,path:relative,start:ticks(row.start),in:ticks(row.in),duration:ticks(row.duration),rate:row.rate,volume:row.volume,fadeIn:ticks(row.fadeIn),fadeOut:ticks(row.fadeOut),fadeOffset:ticks(row.fadeOffset),fadeDuration:ticks(row.fadeDuration),hasAudio:probe.streams.some((s:any)=>s.codec_type==="audio")});
    }
    prepared.set(key,structuredClone(media));
    if(prepared.size>32)prepared.delete(prepared.keys().next().value!);
    return {...m,media};
  } finally {win.destroy();}
}
