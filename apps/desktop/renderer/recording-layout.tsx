import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fullRect, uid, type Command, type LayoutSegment, type Project } from "../../../packages/project-core/index";
import { computeLayout, coverCrop, DEFAULT_CAMERA_FOCUS, DEFAULT_PADDING, isPortrait, kindLabel, layoutKinds, paddingOf,
  type Box, type LayoutKind } from "../../../packages/project-core/layout-kinds";
import { recordingPreset, type RecordingTemplate } from "../../../packages/project-core/recording-layout";
import { BackgroundPicker, type WallpaperDraft, type BackgroundValue } from "./background-picker";
import { canvasBackground } from "./canvas-background";
import { LayoutPanel } from "./layout-panel";
import { NumberRow, Section } from "./panel-controls";
import { units } from "./panel-values";

type Props = { project: Project; edit: (c:Command)=>Promise<any>; disabled:boolean };

export function LayoutSelect({project, value, change, disabled, label, manual=false, clip=false}: Pick<Props,"project"|"disabled"> & {
  value:string; change:(id:string)=>void; label:string; manual?:boolean; clip?:boolean;
}) {
  const id=React.useId();
  const popup=useRef<HTMLDivElement>(null);
  const builtins=[{id:"auto",name:"Auto"}, ...layoutKinds.map(id=>({id,name:kindLabel(id,isPortrait(project.canvas))}))];
  const templates=project.recordingTemplates ?? [];
  const currentDefault=project.recordingDefault ?? "auto";
  const name=(id:string)=>recordingPreset(project,id)?.name ?? builtins.find(o=>o.id===id)?.name ?? "Auto";
  const current=manual?"Edited":name(value);
  const [saved,setSaved]=useState(false);
  function apply(next:string) {
    popup.current?.hidePopover();
    if(!manual && next===value)return;
    change(next);
  }
  return <>
    <button className="st-layout-select" aria-label={label} title={current} disabled={disabled}
      popoverTarget={id} aria-haspopup="dialog"
      onKeyDown={e=>{if(e.key==="Escape" && popup.current?.matches(":popover-open"))e.stopPropagation()}}
      onClick={()=>setSaved(templates.some(t=>t.id===value) && !manual)}>
      <span>{current}</span><svg width="10" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.4"/></svg>
    </button>
    <div id={id} popover="auto" role="dialog" aria-label={label+" choices"} className="st-layout-menu" ref={popup}
      onKeyDown={e=>e.stopPropagation()}>
      {clip && <button className="st-use-default" onClick={()=>apply(currentDefault)}>
        Use default <span title={name(currentDefault)}>{name(currentDefault)}</span>
      </button>}
      <div className="st-layout-tabs">
        <button aria-pressed={!saved} onClick={()=>setSaved(false)}>Built-in</button>
        <button aria-pressed={saved} onClick={()=>setSaved(true)}>Saved{templates.length>0 && " ("+templates.length+")"}</button>
      </div>
      <div key={String(saved)} className="st-layout-list">
        {(saved ? templates : builtins).map(o=><button key={o.id} title={o.name} aria-pressed={!manual && o.id===value} onClick={()=>apply(o.id)}>
          <span>{o.name}</span>
        </button>)}
        {saved && !templates.length && <p>To save a layout for this project, open Customize and choose Save as template.</p>}
      </div>
    </div>
  </>;
}

export function pictureStyle(p:Project, b:Box, camera:boolean, aspect:number): React.CSSProperties {
  const {width,height}=p.canvas;
  const focus=camera ? p.layoutStyle?.cameraFocus ?? DEFAULT_CAMERA_FOCUS : {x:0.5,y:0.5};
  const crop=coverCrop(fullRect(),aspect,b.w/b.h,focus);
  return {position:"absolute",left:b.x/width*100+"%",top:b.y/height*100+"%",width:b.w/width*100+"%",height:b.h/height*100+"%",
    borderRadius:b.r/b.w*100+"% / "+b.r/b.h*100+"%",opacity:b.o,objectFit:"cover",
    objectPosition:(crop.width<1?100*crop.x/(1-crop.width):50)+"% "+(crop.height<1?100*crop.y/(1-crop.height):50)+"%",
    zIndex:camera?1:0,boxShadow:b.r?"0 6px 18px #0004":undefined};
}
// undefined is switched off, null is enabled and still waiting for its first frame.
type Sources = {screen?: HTMLImageElement | null; camera?: HTMLImageElement | null; mirrored:boolean; stopped:boolean};

/** Reuse each frame already decoded by Record. No second capture or per-frame React updates. */
function LivePicture({image,style,role}:{image:HTMLImageElement;style:React.CSSProperties;role:string}) {
  const ref=useRef<HTMLCanvasElement>(null);
  useLayoutEffect(()=>{
    const canvas=ref.current!;
    const ctx=canvas.getContext("2d");
    const draw=()=>{
      if (!image.naturalWidth || !image.naturalHeight) return;
      if (canvas.width!==image.naturalWidth) canvas.width=image.naturalWidth;
      if (canvas.height!==image.naturalHeight) canvas.height=image.naturalHeight;
      ctx?.drawImage(image,0,0);
    };
    image.addEventListener("load",draw);
    draw();
    return ()=>image.removeEventListener("load",draw);
  },[image]);
  return <canvas aria-label={"Live "+role} ref={ref} style={style}/>;
}
type Settings = Props & { send:(method:string,args?:any)=>Promise<any> };
export function RecordingLayout({sources,...props}:Settings & {sources:()=>Sources}) {
  const {project,edit,disabled}=props;
  const [open,setOpen]=useState(false);
  return <div className="st-layout-card">
    <strong>Default layout</strong>
    <LayoutSelect label="Default layout" value={project.recordingDefault ?? "auto"} project={project} disabled={disabled}
      change={id=>void edit({type:"recordingDefault",id})}/>
    <button disabled={disabled} onClick={()=>setOpen(true)}>Customize…</button>
    {open && <TemplateSheet {...props} sources={sources()} close={()=>setOpen(false)}/>}
  </div>;
}

function TemplateSheet({project,send,edit,sources,close,disabled}:Settings & {sources:Sources;close:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{const w=ref.current!;w.showModal();return ()=>w.close()},[]);
  const previous=recordingPreset(project,project.recordingDefault);
  const initial=layoutKinds.find(k=>k===project.recordingDefault) ?? previous?.kind ?? "bubble";
  const [named,setNamed]=useState(false);
  const [name,setName]=useState("");
  const [useDefault,setDefault]=useState(true);
  const [saving,setSaving]=useState(false);
  const [wallpaperDraft,setWallpaperDraft]=useState<WallpaperDraft|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [target,setTarget]=useState<LayoutSegment>({id:"draft",kind:initial,start:0,duration:1,
    position:previous?.position,cameraFirst:previous?.cameraFirst,split:previous?.split});
  const [look,setLook]=useState({...project.layoutStyle,...previous?.style});
  const [background,setBackground]=useState<BackgroundValue>(()=>previous?.background ?? {
    background:project.canvas.background,backdrop:project.canvas.backdrop ?? "solid",gradient:project.canvas.gradient ?? null,
    wallpaperSet:project.canvas.wallpaperSet ?? null,wallpaperId:project.canvas.wallpaperId ?? null,backgroundAssetId:project.canvas.backgroundAssetId ?? null
  });
  const [padding,setPadding]=useState<number|null>(null);
  const canvas={...project.canvas,...background};
  const draft={...project,canvas,layoutStyle:look,layouts:[],clips:[]};
  const aspect=canvas.width/canvas.height;
  const ratio=(img?:HTMLImageElement|null)=>img?.naturalWidth && img.naturalHeight ? img.naturalWidth/img.naturalHeight : 16/9;
  // Match recordingSection's single-source fallback when a device is turned off.
  const kind=sources.camera===undefined ? "screen" : sources.screen===undefined ? "camera" : target.kind!;
  const hint=kind===target.kind ? "" : kind==="screen" ? "Camera is off · Previewing screen only" : "Screen is off · Previewing camera only";
  const boxes=computeLayout(kind,target,{...look,padding:padding??paddingOf(look)},canvas.width,canvas.height,
    {screen:ratio(sources.screen),camera:ratio(sources.camera)});
  async function save(){
    if ((named && !name.trim()) || wallpaperDraft || loading || saving) return;
    if (named && project.recordingTemplates?.some(t=>t.name.toLowerCase()===name.trim().toLowerCase())) {setError("Choose another template name");return;}
    const template:RecordingTemplate={id:uid(),version:1,name:named ? name.trim() : "Custom",kind:target.kind!,position:target.position,
      split:target.split,cameraFirst:target.cameraFirst,background,
      style:{padding:paddingOf(look),cameraShape:look.cameraShape??"rounded",cameraSize:look.cameraSize??1}};
    setSaving(true);
    try {
      const ok=await edit(named ? {type:"recordingTemplate",template,useDefault} : {type:"recordingCustom",layout:template});
      if(ok)close();
      else setError("Couldn’t apply this layout. Please retry.");
    } finally {setSaving(false)}
  }
  return createPortal(<dialog ref={ref} aria-label="Recording layout" className="st-sheet st-template editor-theme"
    onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><h2>Recording layout</h2>
      {hint && <small>{hint}</small>}
      <button aria-label="Close" onClick={close}>×</button></header>
    <div className="st-template-body">
      <div className="inspector">
        <LayoutPanel project={draft} template start={0} end={1} target={target} busy={saving}
          edit={async c=>{if(c.type==="layoutStyle")setLook(v=>({...v,...c.value}))}}
          change={async v=>setTarget(t=>({...t,...v}))} resetBackground={async()=>{}}/>
        <div className="pc-body">
          <Section title="Padding"><NumberRow label="Padding" value={paddingOf(look)} def={DEFAULT_PADDING} {...units.percent(1)}
            spec={{min:0,max:.25,step:.005}} onDraft={setPadding} onCommit={padding=>setLook(v=>({...v,padding}))}/></Section>
          <Section title="Background"><BackgroundPicker recording onWallpaperDraft={setWallpaperDraft} projectId={project.id} revision={project.revision} scopeKey={project.id+":recording"}
            canvas={canvas} change={v=>setBackground(b=>({...b,...v}))} send={async(m,a)=>{
              if(m!=="importBackground")return send(m,a);
              setLoading(true);try{return await send(m,a)}finally{setLoading(false)}
            }}/></Section>
        </div>
      </div>
      <div className="st-layout-stage">
        <div style={{aspectRatio:aspect,width:"min(100cqw, "+100*aspect+"cqh)",background:canvasBackground(canvas,wallpaperDraft?.url)+" center / cover no-repeat"}}>
          {(["screen","camera"] as const).map(role=>{
            if (!boxes[role].o) return null;
            const source=sources[role], camera=role==="camera";
            const style=pictureStyle(draft,boxes[role],camera,ratio(source));
            return source ? <LivePicture key={role} role={role} image={source}
                style={{...style,transform:camera && sources.mirrored?"scaleX(-1)":undefined}}/>
              : <span key={role} style={style}>{source===undefined ? "Source off" : sources.stopped ? "Preview stopped" : "Connecting…"}</span>;
          })}
        </div>
      </div>
    </div>
    {error && <div role="alert">{error}</div>}
    <footer>
      <label><input type="checkbox" checked={named} onChange={e=>{setNamed(e.target.checked);setError("")}}/> Save as template</label>
      {named && <>
        <input autoFocus aria-label="Template name" placeholder="Template name" value={name} maxLength={80} onChange={e=>{setName(e.target.value);setError("")}}/>
        <label><input type="checkbox" checked={useDefault} onChange={e=>setDefault(e.target.checked)}/> Use as default</label>
      </>}
      <button onClick={close}>Cancel</button>
      <button className="primary" disabled={(named && !name.trim()) || disabled || !!wallpaperDraft || loading || saving} onClick={save}>
        {named ? "Save template" : "Use layout"}
      </button>
    </footer>
  </dialog>,document.body);
}
