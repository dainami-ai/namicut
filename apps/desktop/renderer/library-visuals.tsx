import React, { useEffect, useRef, useState } from "react";
import { screenLookCommand } from "../../../packages/project-core/screen-look";
import type { Motion, Project } from "../../../packages/project-core";
import type { LibraryItem } from "../../../packages/motion/catalogue";
import type { PreviewStatus } from "../../../packages/motion/preview-session";
import { MotionPlayer } from "./motion-player";
const errorText=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/^Error invoking remote method 'nami:call': (?:Error: )?/,"");
type Preview={item:LibraryItem;motion:Motion;digest:string};

/** Only visible cards mount an isolated graphic. Files/instructions never execute. */
export function LibraryCover({item,collectionId}:{item?:LibraryItem;collectionId?:string}) {
  const ref=useRef<HTMLDivElement>(null),[visible,setVisible]=useState(false),[preview,setPreview]=useState<Preview|null>(null),[failed,setFailed]=useState(false);
  const visual=collectionId||item?.kind==="style"||item?.kind==="graphic"&&item.native;
  useEffect(()=>{
    const observer=new IntersectionObserver(([entry])=>setVisible(entry.isIntersecting),{rootMargin:"80px"});
    if(ref.current)observer.observe(ref.current);return()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if(!visible||!visual||preview||failed)return;
    let live=true;
    (async()=>{
      let id=item?.kind==="graphic"?item.id:undefined;
      if(!id){const list=await window.nami.call("libraryList",{kind:"graphic",styleId:item?.kind==="style"?item.id:undefined,collectionId,limit:50});id=list.items.find((i:LibraryItem)=>i.native)?.id;}
      if(!id){if(live)setFailed(true);return;}
      const result=await window.nami.call("libraryGraphicPreview",{id});if(live)setPreview(result);
    })().catch(()=>{if(live)setFailed(true);});
    return()=>{live=false;};
  },[visible,visual,item?.id,collectionId,preview,failed]);
  return <div className="library-cover" ref={ref} aria-hidden="true">
    {preview&&visible?<MotionPlayer motion={preview.motion} time={Math.min(1,Math.max(0,preview.motion.duration/1e6-1/30))} playing={false} rate={1}/>:<div className="library-cover-fallback"><svg viewBox="0 0 40 40" width="36" height="36" fill="none" stroke="currentColor" strokeWidth="1.4">{item?.kind==="instruction"?<><path d="M10 7h20v26H10zM15 14h10M15 20h10M15 26h6"/></>:<><rect x="5" y="8" width="30" height="24" rx="3"/><path d="m17 15 9 5-9 5z"/></>}</svg><span>{failed?"Preview unavailable":visual?"Preparing preview…":item?.kind==="instruction"?"Written method":item?.kind==="material"?"Supporting file":"Source files"}</span></div>}
  </div>;
}
export function GraphicDetail({item,project,start,trackId,onAdded,onFile}:{item:LibraryItem;project:Project|null;start:number;trackId:string;onAdded:(state:any)=>void;onFile:(path:string)=>void}) {
  const [preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(""),[attempt,setAttempt]=useState(0),[busy,setBusy]=useState(false);
  const [time,setTime]=useState(0),[playing,setPlaying]=useState(false),[fit,setFit]=useState(false),[status,setStatus]=useState<PreviewStatus>({kind:"loading",retained:false});
  useEffect(()=>{let live=true;setPreview(null);setError("");setPlaying(false);setStatus({kind:"loading",retained:false});window.nami.call("libraryGraphicPreview",{id:item.id}).then(v=>{if(live){setPreview(v);setTime(Math.min(1,v.motion.duration/1e6-1/30));}}).catch(e=>{if(live)setError(errorText(e));});return()=>{live=false;};},[item.id,attempt]);
  const motion=preview?.motion,duration=motion?motion.duration/1e6:0;
  useEffect(()=>{
    if(!playing||!duration)return;
    const began=performance.now(),initial=time;
    const timer=setInterval(()=>{const t=initial+(performance.now()-began)/1000;if(t>=duration){setPlaying(false);setTime(Math.max(0,duration-1/30));}else setTime(t);},33);
    return()=>clearInterval(timer);
  },[playing,duration]);
  async function change(key:string,value:string|number|boolean) {
    if(!motion)return;setBusy(true);setPlaying(false);setError("");
    try{const updated=await window.nami.call("libraryPreviewValues",{previewId:motion.id,parameters:{[key]:value}});setPreview(p=>p?{...p,motion:updated}:p);}catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  const dimensions=preview?.item.width&&preview.item.height?`${preview.item.width} × ${preview.item.height}`:"Source dimensions";
  const mismatch=!!(project&&preview?.item.width&&preview.item.height&&Math.abs(preview.item.width/preview.item.height-project.canvas.width/project.canvas.height)>.01);
  const variables=motion?.package?.variables||Object.entries(motion?.parameters||{}).map(([id,value])=>({id,type:typeof value,default:value,label:id}));
  return <div className="library-graphic-detail">
    <div className="library-preview-column"><div className="library-stage">{motion?<MotionPlayer key={attempt} motion={motion} time={time} playing={playing} rate={1} onStatus={setStatus}/>:<p>{error?"Preview unavailable":"Preparing animation…"}</p>}</div>
      <div className="library-playback"><button disabled={!motion||status.kind!=="ready"||busy} onClick={()=>{if(!playing&&time>=duration-1/30)setTime(0);setPlaying(v=>!v);}}>{playing?"Pause":"Play"}</button><input aria-label="Preview time" type="range" min={0} max={Math.max(0,duration-1/30)} step={1/30} value={time} disabled={!motion} onChange={e=>{setPlaying(false);setTime(Number(e.target.value));}}/><span>{time.toFixed(1)} / {duration.toFixed(1)}s</span></div>
      <p className="library-preview-meta">{dimensions}{motion?` · ${(motion.duration/1e6).toFixed(1)} seconds`:""} · Silent preview</p>
      <button onClick={()=>onFile(item.path)}>Source and dependencies</button>
    </div>
    <div className="library-control-panel"><button className="library-add" disabled={!motion||!project||busy||status.kind!=="ready"||!!error||(mismatch&&!fit)} onClick={async()=>{setBusy(true);setError("");setPlaying(false);try{onAdded(await window.nami.call("libraryGraphicAdd",{previewId:motion!.id,projectId:project!.id,revision:project!.revision,start,trackId,fitToCanvas:fit}));}catch(e){setError(errorText(e));}finally{setBusy(false);}}}>{busy?"Preparing…":"Add to video"}</button><h4 className="library-controls-heading">Controls</h4>{!variables.length&&<p>This graphic has no declared controls. Edit its source with your agent.</p>}
      {variables.map(v=>{const value=motion?.parameters[v.id]??v.default??"";return <label key={v.id} className={`library-variable${["boolean","number","color","enum","image"].includes(v.type)?" library-variable-inline":""}`}><span>{v.label||v.id}</span>{v.type==="boolean"?<input disabled={busy} type="checkbox" checked={Boolean(value)} onChange={e=>void change(v.id,e.target.checked)}/>:v.type==="enum"?<select disabled={busy} value={String(value)} onChange={e=>void change(v.id,e.target.value)}>{("options" in v?v.options:[])?.map(o=><option key={o.value} value={o.value}>{o.label||o.value}</option>)}</select>:v.type==="image"?<select disabled={busy} value={String(value)} onChange={e=>void change(v.id,e.target.value)}>{[...new Map<string,string>([...(("options" in v?v.options:[])||[]).map((o:any)=>[String(o.value),String(o.label||o.value.split("/").at(-1))] as [string,string]),[String(value),String(value).split("/").at(-1)||""]]).entries()].map(([k,l])=><option key={k} value={k}>{l}</option>)}</select>:v.type==="color"?<div className="library-colour"><input key={`${motion?.revision}-${v.id}-swatch`} aria-label={`${v.label||v.id} colour`} disabled={busy||!/^#[a-f0-9]{6}$/i.test(String(value))} type="color" defaultValue={/^#[a-f0-9]{6}$/i.test(String(value))?String(value):"#000000"} onBlur={e=>{if(e.target.value!==String(value))void change(v.id,e.target.value);}}/><input key={`${motion?.revision}-${v.id}-hex`} aria-label={`${v.label||v.id} hex`} disabled={busy} type="text" defaultValue={String(value)} onBlur={e=>{if(e.target.value!==String(value))void change(v.id,e.target.value);}}/></div>:v.type==="string"?<textarea key={`${motion?.revision}-${v.id}`} rows={String(value).length>80?5:2} disabled={busy} defaultValue={String(value)} onBlur={e=>{if(e.target.value!==String(value))void change(v.id,e.target.value);}}/>:<input key={`${motion?.revision}-${v.id}`} disabled={busy} type={v.type==="number"?"number":"text"} step="any" defaultValue={String(value)} onBlur={e=>{if(v.type==="number"&&!Number.isFinite(e.target.valueAsNumber)){e.target.value=String(value);return;}if(e.target.value!==String(value))void change(v.id,v.type==="number"?e.target.valueAsNumber:e.target.value);}}/>}</label>;})}
      {mismatch&&<label className="library-fit-choice"><input type="checkbox" checked={fit} onChange={e=>setFit(e.target.checked)}/><span>Fit this {dimensions} graphic inside the {project?.canvas.width} × {project?.canvas.height} video</span></label>}

      <p className="library-preview-meta">Added at {(start/1e6).toFixed(1)}s. Edit this copy in Clip after adding.</p>
      {(error||status.kind==="error")&&<div className="library-detail-error" role="alert"><p>{error||status.message}</p><button disabled={busy} onClick={()=>setAttempt(v=>v+1)}>Retry preview</button></div>}
    </div>
  </div>;
}
export function StyleDetail({item,project,onState,onGraphic,onBrowse,onFile}:{item:LibraryItem;project:Project|null;onState:(state:any)=>void;onGraphic:(item:LibraryItem)=>void;onBrowse:()=>void;onFile:(path:string)=>void}) {
  const [style,setStyle]=useState<any>(null),[graphics,setGraphics]=useState<LibraryItem[]>([]),[error,setError]=useState(""),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{let live=true;setStyle(null);setError("");Promise.all([window.nami.call("libraryStyle",{id:item.id}),window.nami.call("libraryList",{kind:"graphic",styleId:item.id,limit:6})]).then(([s,g])=>{if(live){setStyle(s);setGraphics(g.items);}}).catch(e=>{if(live)setError(errorText(e));});return()=>{live=false;};},[item.id,attempt]);
  return <div className="library-style-detail"><div className="library-style-graphics"><h4>Graphics in this style</h4><div className="library-grid">{graphics.map(g=><button className="library-tile" key={g.id} onClick={()=>onGraphic(g)}><LibraryCover item={g}/><strong>{g.name}</strong></button>)}</div>{!graphics.length&&<p>No graphics listed in this style.</p>}<button onClick={onBrowse}>Browse all graphics</button></div><div className="library-control-panel"><button className="library-add" disabled={!project||!style||busy} onClick={async()=>{setBusy(true);setError("");try{onState(await window.nami.call("selectGuidance",{projectId:project!.id,revision:project!.revision,style:item.id}));}catch(e){setError(errorText(e));}finally{setBusy(false);}}}>{busy?"Saving style…":"Use this style"}</button>{style?.parts?.screenLook&&<button className="library-secondary" disabled={!project||busy} title="Background, window, camera bubble and zoom for screen recordings" onClick={async()=>{setBusy(true);setError("");try{onState(await window.nami.call("edit",{revision:project!.revision,command:screenLookCommand(style.parts.screenLook,{styleId:item.itemId,version:item.version||"0.0.0"})}));}catch(e){setError(errorText(e));}finally{setBusy(false);}}}>Use screen look</button>}<h4 className="library-controls-heading">Style rules</h4>{style&&<><pre>{style.text}</pre><h4>Materials</h4><ul className="library-materials">{style.files.filter((f:any)=>!["guide","manifest"].includes(f.role)).map((f:any)=><li key={f.path}><button onClick={()=>onFile(f.path)}>{f.path.split("/").at(-1)}</button><span>{f.role}</span></li>)}</ul>{!style.files.some((f:any)=>!["guide","manifest"].includes(f.role))&&<p>No shared materials declared.</p>}</>}
<p className="library-preview-meta">Saves these rules and materials with this video. Existing clips keep their current design.</p>{project?.library?.style&&<p>Project style: {project.library.style.name}</p>}
      {error&&<div role="alert"><p>{error}</p><button onClick={()=>setAttempt(v=>v+1)}>Retry</button></div>}
    </div></div>;
}
export function PinnedStyle({project}:{project:Project}) {
  const [context,setContext]=useState<any>(null),[error,setError]=useState("");
  useEffect(()=>{let live=true;window.nami.call("projectStyle",{projectId:project.id}).then(v=>{if(live)setContext(v);}).catch(e=>{if(live)setError(errorText(e));});return()=>{live=false;};},[project.id,project.library?.style?.ref.digest]);
  return <section className="library-pinned-rules"><h3>{project.library?.style?.name}</h3><p>Rules saved with this video</p>{error?<p role="alert">{error}</p>:<pre>{context?.text||"Loading rules…"}</pre>}{context&&<p>{context.files.length} files saved with this style.</p>}</section>;
}
