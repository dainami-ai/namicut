import React, { useEffect, useRef, useState } from "react";

import type { Motion, Project } from "../../../packages/project-core";
import { graphicControls, needsGraphicFit } from "../../../packages/motion/graphic-controls";
import type { LibraryItem } from "../../../packages/motion/catalogue";
import type { PreviewStatus } from "../../../packages/motion/preview-session";
import { MotionPlayer } from "./motion-player";
const errorText=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/^Error invoking remote method 'nami:call': (?:Error: )?/,"");
export const previewBackdrop={backgroundImage:"url(./wallpapers/graphite-02/landscape-thumb.webp)",backgroundSize:"cover",backgroundPosition:"center"};
type Preview={item:LibraryItem;motion:Motion;digest:string};

function posterTime(item:LibraryItem,seconds:number) {
  return item.tags.includes("transition") ? seconds*.27 : Math.min(1,seconds/2);
}

export function stylePreview(items: LibraryItem[]) {
  const eligible = items.filter(i=>i.kind==="graphic" && i.native);
  return eligible.find(i=>i.tags.includes("reel")) ?? eligible[0];
}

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
      if(!id){const list=await window.nami.call("libraryList",{kind:"graphic",styleId:item?.kind==="style"?item.id:undefined,collectionId,limit:200});id=stylePreview(list.items)?.id;}
      if(!id){if(live)setFailed(true);return;}
      const result=await window.nami.call("libraryGraphicPreview",{id});if(live)setPreview(result);
    })().catch(()=>{if(live)setFailed(true);});
    return()=>{live=false;};
  },[visible,visual,item?.id,collectionId,preview,failed]);
  const [frame,setFrame]=useState<number|null>(null);
  useEffect(()=>{
    const button=ref.current?.closest("button");
    if(!visible||!preview||!button)return;
    const reduced=matchMedia("(prefers-reduced-motion: reduce)");
    let timer:number|undefined,clock:number|undefined;
    const stop=()=>{clearTimeout(timer);clearInterval(clock);setFrame(null);};
    const start=()=>{
      stop();
      if(reduced.matches)return;
      timer=window.setTimeout(()=>{
        const startTime=performance.now();
        const duration=preview.motion.duration/1e6;
        clock=window.setInterval(()=>setFrame(((performance.now()-startTime)/1000)%duration),33);
      },180);
    };
    const focus=()=>{if(button.matches(":focus-visible"))start();};
    button.addEventListener("mouseenter",start);
    button.addEventListener("mouseleave",stop);
    button.addEventListener("focus",focus);
    button.addEventListener("blur",stop);
    reduced.addEventListener("change",stop);
    if(button.matches(":hover, :focus-visible"))start();
    return ()=>{
      stop();
      button.removeEventListener("mouseenter",start);
      button.removeEventListener("mouseleave",stop);
      button.removeEventListener("focus",focus);
      button.removeEventListener("blur",stop);
      reduced.removeEventListener("change",stop);
    };
  },[visible,preview]);
  return <div className="library-cover" style={visual?previewBackdrop:undefined} ref={ref} aria-hidden="true" data-running={frame!==null}>
    {preview&&visible?<MotionPlayer motion={preview.motion} time={frame??posterTime(preview.item,preview.motion.duration/1e6)} playing={frame!==null} rate={1}/>:<div className="library-cover-fallback"><svg viewBox="0 0 40 40" width="36" height="36" fill="none" stroke="currentColor" strokeWidth="1.4">{item?.kind==="instruction"?<><path d="M10 7h20v26H10zM15 14h10M15 20h10M15 26h6"/></>:<><rect x="5" y="8" width="30" height="24" rx="3"/><path d="m17 15 9 5-9 5z"/></>}</svg><span>{failed?(item?.kind==="style"?"Style guide":"Collection"):visual?"Preparing preview…":item?.kind==="instruction"?"Written method":item?.kind==="material"?"Supporting file":"Source files"}</span></div>}
  </div>;
}
export function GraphicDetail({item,project,start,trackId,onAdded,onFile,previewOnly,chooseProject}:{chooseProject?:(previewId:string)=>void;previewOnly?:boolean;item:LibraryItem;project:Project|null;start:number;trackId:string;onAdded:(state:any)=>void;onFile:(path:string)=>void}) {
  const [preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(""),[attempt,setAttempt]=useState(0),[busy,setBusy]=useState(false);
  const [isolated,setIsolated]=useState(false);
  const [time,setTime]=useState(0),[playing,setPlaying]=useState(false),[fit,setFit]=useState(false),[status,setStatus]=useState<PreviewStatus>({kind:"loading",retained:false});
  useEffect(()=>{let live=true;setPreview(null);setError("");setPlaying(false);setStatus({kind:"loading",retained:false});window.nami.call("libraryGraphicPreview",{id:item.id}).then(v=>{if(live){setPreview(v);setTime(posterTime(item,v.motion.duration/1e6));}}).catch(e=>{if(live)setError(errorText(e));});return()=>{live=false;};},[item.id,attempt]);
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
  const mismatch=!!(project && preview && needsGraphicFit(preview.item,project.canvas));
  const variables=motion ? graphicControls(motion) : [];
  const player = (
    <div className="library-preview-column"><div className={"library-stage"+((item.height||0)>(item.width||0)?" lib-tall":"")} style={isolated?undefined:previewBackdrop}>{motion?<MotionPlayer key={attempt} motion={motion} time={time} playing={playing} rate={1} onStatus={setStatus}/>:<p>{error?"Preview unavailable":"Preparing animation…"}</p>}</div>
      <div className="library-playback"><button disabled={!motion||status.kind!=="ready"||busy} onClick={()=>{if(!playing&&time>=duration-1/30)setTime(0);setPlaying(v=>!v);}}>{playing?"Pause":"Play"}</button><input aria-label="Preview time" type="range" min={0} max={Math.max(0,duration-1/30)} step={1/30} value={time} disabled={!motion} onChange={e=>{setPlaying(false);setTime(Number(e.target.value));}}/><span>{time.toFixed(1)} / {duration.toFixed(1)}s</span></div>
      {!previewOnly&&<p className="library-preview-meta">{dimensions}{motion?` · ${(motion.duration/1e6).toFixed(1)} seconds`:""} · Silent preview</p>}
      {!previewOnly&&<button aria-pressed={isolated} onClick={()=>setIsolated(v=>!v)}>{isolated?"Show on background":"Show graphic only"}</button>}
      {!previewOnly&&<button onClick={()=>onFile(item.path)}>Source and dependencies</button>}
    </div>
  );
  if(previewOnly)return <>{player}{error&&<p role="alert">{error}</p>}</>;
  return <div className="library-graphic-detail">{player}
    <div className="library-control-panel">
      {!project&&chooseProject&&<button className="library-add" disabled={!motion||busy||status.kind!=="ready"||!!error} onClick={()=>chooseProject(motion!.id)}>Add to video</button>}
      {project&&<button className="library-add" disabled={!motion||!project||busy||status.kind!=="ready"||!!error||(mismatch&&!fit)} onClick={async()=>{setBusy(true);setError("");setPlaying(false);try{onAdded(await window.nami.call("libraryGraphicAdd",{previewId:motion!.id,projectId:project!.id,revision:project!.revision,start,trackId,fitToCanvas:fit}));}catch(e){setError(errorText(e));}finally{setBusy(false);}}}>{busy?"Preparing…":"Add to video"}</button>}<h4 className="library-controls-heading">Controls</h4>{!variables.length&&<p>This graphic has no declared controls. Edit its source with your agent.</p>}
      {variables.map(v=>{const value=motion?.parameters[v.id]??v.default??"";return <label key={v.id} className={`library-variable${["boolean","number","color","enum","image"].includes(v.type)?" library-variable-inline":""}`}><span>{v.label||v.id}</span>{v.type==="boolean"?<input disabled={busy} type="checkbox" checked={Boolean(value)} onChange={e=>void change(v.id,e.target.checked)}/>:v.type==="enum"?<select disabled={busy} value={String(value)} onChange={e=>void change(v.id,e.target.value)}>{("options" in v?v.options:[])?.map(o=><option key={o.value} value={o.value}>{o.label||o.value}</option>)}</select>:v.type==="image"?<select disabled={busy} value={String(value)} onChange={e=>void change(v.id,e.target.value)}>{[...new Map<string,string>([...(("options" in v?v.options:[])||[]).map((o:any)=>[String(o.value),String(o.label||o.value.split("/").at(-1))] as [string,string]),[String(value),String(value).split("/").at(-1)||""]]).entries()].map(([k,l])=><option key={k} value={k}>{l}</option>)}</select>:v.type==="color"?<div className="library-colour"><input key={`${motion?.revision}-${v.id}-swatch`} aria-label={`${v.label||v.id} colour`} disabled={busy||!/^#[a-f0-9]{6}$/i.test(String(value))} type="color" defaultValue={/^#[a-f0-9]{6}$/i.test(String(value))?String(value):"#000000"} onBlur={e=>{if(e.target.value!==String(value))void change(v.id,e.target.value);}}/><input key={`${motion?.revision}-${v.id}-hex`} aria-label={`${v.label||v.id} hex`} disabled={busy} type="text" defaultValue={String(value)} onBlur={e=>{if(e.target.value!==String(value))void change(v.id,e.target.value);}}/></div>:v.type==="string"?<textarea key={`${motion?.revision}-${v.id}`} rows={String(value).length>80?5:2} disabled={busy} defaultValue={String(value)} onBlur={e=>{if(e.target.value!==String(value))void change(v.id,e.target.value);}}/>:<input key={`${motion?.revision}-${v.id}`} disabled={busy} type={v.type==="number"?"number":"text"} step="any" defaultValue={String(value)} onBlur={e=>{if(v.type==="number"&&!Number.isFinite(e.target.valueAsNumber)){e.target.value=String(value);return;}if(e.target.value!==String(value))void change(v.id,v.type==="number"?e.target.valueAsNumber:e.target.value);}}/>}</label>;})}
      {mismatch&&<label className="library-fit-choice"><input type="checkbox" checked={fit} onChange={e=>setFit(e.target.checked)}/><span>Fit this {dimensions} graphic inside the {project?.canvas.width} × {project?.canvas.height} video</span></label>}

      {project&&<p className="library-preview-meta">Insert at {(start/1e6).toFixed(1)}s. Edit this copy in Clip after adding.</p>}
      {(error||status.kind==="error")&&<div className="library-detail-error" role="alert"><p>{error||status.message}</p><button disabled={busy} onClick={()=>setAttempt(v=>v+1)}>Retry preview</button></div>}
    </div>
  </div>;
}
export function PinnedStyle({project}:{project:Project}) {
  const [context,setContext]=useState<any>(null),[error,setError]=useState("");
  useEffect(()=>{let live=true;window.nami.call("projectStyle",{projectId:project.id}).then(v=>{if(live)setContext(v);}).catch(e=>{if(live)setError(errorText(e));});return()=>{live=false;};},[project.id,project.library?.style?.ref.digest]);
  return <section className="library-pinned-rules"><h3>{project.library?.style?.name}</h3><p>Rules saved with this video</p>{error?<p role="alert">{error}</p>:<pre>{context?.text||"Loading rules…"}</pre>}{context&&<p>{context.files.length} files saved with this style.</p>}</section>;
}
