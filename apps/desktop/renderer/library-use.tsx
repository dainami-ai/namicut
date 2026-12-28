import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { WORK_STAGES } from "../../../packages/project-core/home-types";
import type { Project } from "../../../packages/project-core";
import type { LibraryItem, LibraryListing } from "../../../packages/motion/catalogue";
import { AgentLogo } from "./agents-ui";
import { onApp } from "./app-events";
import { useDialogFocus } from "./dialog-focus";
import { HomePicture } from "./home-picture";
import { StageChip, shortDate } from "./home-stage";
import { HomePick } from "./home-toolbar";
import { RowMenu } from "./library-cards";
import { DoneMark, LibraryIcon, Line } from "./library-icons";
import { Cover, errorText } from "./library-visuals";
import { toast } from "./toast";
import type { ProjectRow } from "./workspace-home";
import "./library-browser.css";

export function Popup({name,className="",close,busy=false,children}:{name:string;className?:string;close:()=>void;busy?:boolean;children:React.ReactNode}) {
  const root=useRef<HTMLElement>(null);
  useDialogFocus(root,true,true);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!busy&&!document.querySelector(".page-popup,.home-pick-menu")){e.preventDefault();e.stopPropagation();close();}};
    document.addEventListener("keydown",key,true);
    return ()=>document.removeEventListener("keydown",key,true);
  });
  return createPortal(<div className="lib-shade" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)close();}}>
    <section ref={root} tabIndex={-1} className={"lib-pop "+className} role="dialog" aria-modal="true" aria-label={name}>
      <button className="lib-x" aria-label="Close" disabled={busy} onClick={close}><Line name="close" size={15}/></button>{children}
    </section>
  </div>,document.body);
}

type Card={id:string;picture:React.ReactNode;name:string;date?:string};
const VideoCard=({id,picture,name,date,picked,busy,pick,go}:Card&{picked:boolean;busy:boolean;pick:(id:string)=>void;go?:(id:string)=>void})=><button className="lib-video" aria-pressed={picked} disabled={busy} onClick={()=>pick(id)} onDoubleClick={go&&(()=>go(id))}>
  <span className="lib-video-picture">{picture}{picked&&<DoneMark/>}</span><b>{name}</b>{date&&<small>{date}</small>}</button>;
const ProjectPicture=({p}:{p:ProjectRow})=><HomePicture id={p.id} has={p.hasPreview} kind={p.kind} version={`${p.updatedAt??""}|${p.picture??""}`}/>;
const matches=(p:ProjectRow,words:string)=>!p.unavailable&&p.stage!=="Archived"&&(!words||p.name.toLowerCase().includes(words));
const latest=(a:ProjectRow,b:ProjectRow)=>(b.updatedAt??"").localeCompare(a.updatedAt??"");
const Search=({value,change}:{value:string;change:(v:string)=>void})=><label className="lib-search"><LibraryIcon name="source-material"/><input type="search" placeholder="Search videos" aria-label="Search videos" value={value} onChange={e=>change(e.target.value)}/></label>;

/** The film on a style's page: a finished video of theirs, or a file. */
export function ChooseFilm({name,tall,cover,projects,apply,close}:{name:string;tall:boolean;cover:React.ReactNode;projects:ProjectRow[];apply:(film:{projectId:string}|{path:string})=>Promise<void>;close:()=>void}) {
  const [query,setQuery]=useState(""),[picked,setPicked]=useState<string|null>(null),[file,setFile]=useState<{path:string;name:string;picture:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const words=query.trim().toLowerCase(),rows=projects.filter(p=>p.hasFilm&&matches(p,words)).sort(latest);
  // A search can hide the picked one. Then nothing is picked.
  const on=picked===""?words?null:"":rows.some(p=>p.id===picked)?picked:null;
  const run=async(work:()=>Promise<void>)=>{setBusy(true);setError("");try{await work();}catch(e){setError(errorText(e));}finally{setBusy(false);}};
  const browse=()=>void run(async()=>{const found=await window.nami.call("libraryPickFilm");if(found){setFile(found);setPicked("");}});
  const go=(id=on)=>{if(id!==null&&!busy)void run(()=>apply(id?{projectId:id}:{path:file!.path}));};
  return <Popup name={"Choose a video for "+name} className="lib-choose" close={close} busy={busy}>
    <div className="lib-choose-item"><div className={"lib-choose-film"+(tall?" tall":"")}>{cover}</div><h2>{name}</h2></div>
    <div className="lib-choose-side">
      <div className="lib-choose-top"><h3>Choose a video</h3><Search value={query} change={setQuery}/></div>
      <div className="lib-videos">{!words&&<VideoCard id="" picture={file?<img src={file.picture} alt=""/>:<Line name="plus" size={22}/>} name={file?.name??"From your computer"} picked={on===""} busy={busy} pick={browse}/>}
        {rows.map(p=><VideoCard key={p.id} id={p.id} picture={<ProjectPicture p={p}/>} name={p.name} date={p.updatedAt&&shortDate(p.updatedAt)} picked={on===p.id} busy={busy} pick={setPicked} go={go}/>)}
        {!rows.length&&words&&<p>No videos match.</p>}</div>
      <div className="lib-choose-foot">{error&&<span role="alert">{error}</span>}<button disabled={busy} onClick={close}>Cancel</button><button className="primary" disabled={busy||on===null} onClick={()=>go()}>{busy?"One moment…":"Use this video"}</button></div>
    </div>
  </Popup>;
}

/** Which video gets it: the person's own videos, as Home shows them. */
export function ChooseVideo({item,line,cover,projects,apply,close}:{item:{name:string;kind:string;aspect?:string};line:string;cover:React.ReactNode;projects:ProjectRow[];apply:(projectId:string|null)=>Promise<void>;close:()=>void}) {
  const [query,setQuery]=useState(""),[stage,setStage]=useState("All stages"),[sort,setSort]=useState("recent"),[picked,setPicked]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const words=query.trim().toLowerCase(),all=stage==="All stages";
  const rows=projects.filter(p=>matches(p,words)&&(all||p.stage===stage)).sort((a,b)=>sort==="name"?a.name.localeCompare(b.name):latest(a,b));
  const verb=item.kind==="style"?"Use style":item.kind==="instruction"?"Use skill":"Add";
  // A search or filter can hide the picked one. Then nothing is picked.
  const on=picked===""?words||!all?null:"":rows.some(p=>p.id===picked)?picked:null;
  const go=async(id=on)=>{if(id===null||busy)return;setBusy(true);setError("");try{await apply(id||null);}catch(e){setError(errorText(e));setBusy(false);}};
  const card=(id:string,picture:React.ReactNode,name:string,date?:string)=><VideoCard key={id} {...{id,picture,name,date,busy}} picked={on===id} pick={setPicked} go={go}/>;
  return <Popup name={"Choose a video for "+item.name} className="lib-choose" close={close} busy={busy}>
    <div className="lib-choose-item"><div className={"lib-choose-film"+(item.aspect==="portrait"?" tall":"")}>{cover}</div><div><h2>{verb==="Add"?"Add":"Use"} {item.name}</h2>{line&&<p>{line}</p>}</div></div>
    <div className="lib-choose-side">
      <div className="lib-choose-top"><h3>Choose one of your videos</h3>
        <Search value={query} change={setQuery}/>
        <div className="lib-row">
          <HomePick label="Filter stage" value={stage} onPick={setStage} shown={all?"Stage":stage} options={[{value:"All stages",label:"All stages"},...WORK_STAGES.map((s,i)=>({value:s as string,label:s as string,dot:s,divider:i===0}))]}/>
          <HomePick label="Sort videos" value={sort} onPick={setSort} options={[{value:"recent",label:"Recently edited"},{value:"name",label:"Name"}]}/>
        </div></div>
      <div className="lib-videos">{!words&&all&&card("",<Line name="plus" size={22}/>,"New video")}
        {rows.map(p=>card(p.id,<><ProjectPicture p={p}/><StageChip stage={p.stage}/></>,p.name,p.updatedAt&&shortDate(p.updatedAt)))}
        {!rows.length&&(words||!all)&&<p>No videos match.</p>}</div>
      <div className="lib-choose-foot">{error&&<span role="alert">{error}</span>}<button disabled={busy} onClick={close}>Cancel</button><button className="primary" disabled={busy||on===null} onClick={()=>void go()}>{busy?"One moment…":verb}</button></div>
    </div>
  </Popup>;
}

/** Making a style is the agent's job. One message to copy starts it. */
export function CreateStyle({close,project,connectAgent}:{close:()=>void;project:Project|null;connectAgent?:()=>void}) {
  const ask=`Turn ${project?`“${project.name}”`:"my last finished video"} into a NamiCut style. Show me what you keep before you save it.`;
  return <Popup name="Create a style" className="lib-ask" close={close}>
    <h2>Create a style</h2><p>Ask your agent. It can learn from a video you like, or from one you made.</p>
    <div className="lib-message"><p>“{ask}”</p>
      <div className="lib-row"><button className="primary" onClick={async()=>{try{await navigator.clipboard.writeText(ask);close();toast("Copied. Paste it to your agent.");}catch{toast("Could not copy. Select the words instead.");}}}>Copy message</button>
        {connectAgent&&<button onClick={connectAgent}>Connect an agent</button>}</div></div>
  </Popup>;
}

/* ---- after a style is on ---- */
type Send=(method:string,args?:any)=>Promise<any>;
/** Only what is missing, in this order: a clip, then an agent. With both, a short note under the style's chip. */
export function StyleNext({project,agentOn,busy,send,onRecord,onConnect,done}:{project:Project;agentOn:boolean;busy:boolean;send:Send;onRecord:()=>void;onConnect:()=>void;done:()=>void}) {
  const [skipped,setSkipped]=useState<string[]>([]),[over,setOver]=useState(false),skip=(v:string)=>setSkipped(all=>[...all,v]);
  const missing=!project.clips.length&&!skipped.includes("video")?"video":!agentOn&&!skipped.includes("agent")?"agent":"";
  const add=(files?:string[])=>void send("import",{revision:project.revision,...(files?{files}:{})});
  useEffect(()=>{if(!missing&&!agentOn)done();},[missing,agentOn]);
  if(missing==="video")return <Popup name="Add your video" className="lib-ask" close={()=>skip("video")}>
    <h2>Add your video</h2><p>{project.name} is empty.</p>
    <div className={"lib-drop"+(over?" over":"")} onDragOver={e=>{e.preventDefault();setOver(true);}} onDragLeave={()=>setOver(false)}
      onDrop={e=>{e.preventDefault();setOver(false);const files=[...e.dataTransfer.files].map(f=>window.nami.pathFor?.(f)||"").filter(Boolean);if(files.length)add(files);}}>
      <Line name="film" size={34} weight={1.5}/><p>Drop a video here</p>
      <div className="lib-row"><button className="primary" disabled={busy} onClick={()=>add()}>Choose a file</button><button disabled={busy} onClick={onRecord}>Record</button></div></div>
  </Popup>;
  if(missing==="agent")return <Popup name="Connect your agent" className="lib-ask" close={()=>skip("agent")}>
    <h2>Connect your agent</h2><p>It edits the video for you.</p>
    <div className="lib-agents">{[["Claude","Claude Desktop"],["Codex","Codex"],["Cursor","Cursor"]].map(([name,logo])=><button key={name} onClick={onConnect}><AgentLogo name={logo} size="large"/>{name}<span>Connect</span></button>)}</div>
    <div className="lib-row"><button onClick={()=>skip("agent")}>Later</button></div>
  </Popup>;
  return agentOn&&project.library?.style?<StyleTip name={project.library.style.name} done={done}/>:null;
}
function StyleTip({name,done}:{name:string;done:()=>void}) {
  const [at,setAt]=useState<{left:number;top:number;arrow:number}|null>(null);
  useLayoutEffect(()=>{
    const place=()=>{const r=document.querySelector(".style-chip")?.getBoundingClientRect();if(!r)return setAt(null);const left=Math.max(12,Math.min(r.left,innerWidth-302));setAt({left,top:r.bottom+13,arrow:Math.max(12,r.left-left+r.width/2-6)});};
    place();const watch=new ResizeObserver(place),chip=document.querySelector(".style-chip");watch.observe(document.body);if(chip)watch.observe(chip);
    return ()=>watch.disconnect();
  },[name]);
  return at&&createPortal(<div className="style-tip" role="status" style={{left:at.left,top:at.top,"--at":at.arrow+"px"} as React.CSSProperties}>
    <h4>{name} is on</h4><p>Ask your agent to edit this video. It will use this style.</p><button className="primary" onClick={done}>Got it</button></div>,document.body);
}

/** The style on this video, beside its name. */
export function StyleChip({project,busy,send,onOpen,onChange}:{project:Project;busy:boolean;send:Send;onOpen:(id:string|null)=>void;onChange:()=>void}) {
  const pin=project.library!.style!,[item,setItem]=useState<LibraryItem|null>(null),[menu,setMenu]=useState<HTMLElement|null>(null),[fresh,setFresh]=useState(0);
  useEffect(()=>onApp(e=>{if(e.type==="libraryChanged")setFresh(v=>v+1);}),[]);
  useEffect(()=>{
    let live=true;
    void (async()=>{
      for(let cursor:number|undefined=0;live&&cursor!==undefined;){
        const v:LibraryListing=await window.nami.call("libraryList",{kind:"style",limit:200,cursor}),found=v.items.find(i=>i.itemId===pin.ref.itemId&&i.collectionId.slice(i.rootId.length+1)===pin.ref.collectionId);
        cursor=found?undefined:v.nextCursor;
        if(live&&cursor===undefined)setItem(found??null);
      }
    })().catch(()=>{});
    return ()=>{live=false;};
  },[pin.ref.collectionId,pin.ref.itemId,fresh]);
  async function takeOff(){
    const state=await send("selectGuidance",{projectId:project.id,revision:project.revision,style:null});
    if(state?.project)toast(pin.name+" taken off",()=>void undoStyle(send,state.project));
  }
  return <>
    <button className={"style-chip"+(menu?" on":"")} title={pin.name} aria-label={"Style: "+pin.name} aria-haspopup="menu" aria-expanded={!!menu} onClick={e=>setMenu(menu?null:e.currentTarget)}>
      {item?.posterPath?<Cover item={{...item,kind:"material",native:false,previewPath:undefined}}/>:<Line name="film" size={18}/>}<span>{pin.name}</span></button>
    {menu&&<RowMenu anchor={menu} onClose={()=>setMenu(null)} rows={[["eye","See style",()=>onOpen(item?.id??null)],["swap","Change style",onChange],...(busy?[]:[["close","Take off",()=>void takeOff()] as ["close",string,()=>void]])]}/>}
  </>;
}
/** Put back what the last style change did, while it is still the newest change. */
export async function undoStyle(send:Send,after:Project) {
  const now=await window.nami.call("state");
  if(now.project?.id!==after.id||now.project.revision!==after.revision)return toast("The video changed since. Pick the style again.");
  await send("history",{projectId:after.id,direction:"undo"});
}
