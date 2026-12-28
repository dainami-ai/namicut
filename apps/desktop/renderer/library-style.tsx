import React, { useEffect, useState } from "react";
import type { Project } from "../../../packages/project-core";
import type { LibraryItem, LibraryListing } from "../../../packages/motion/catalogue";
import { screenLookCommand } from "../../../packages/project-core/screen-look";
import { GraphicDetail, LibraryCover, stylePreview } from "./library-visuals";
import { audioName, Poster, isAudio, LibraryIcon, StyleFilm, Waveform } from "./library-cards";

const errorText=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/^Error invoking remote method 'nami:call': (?:Error: )?/,"");

export function AgentRequest({close,project,connectAgent}:{
  close?:()=>void;project:Project|null;connectAgent?:()=>void;
}){
  const sources = [
    ["learn-reference","Reference video","Learn the pacing, graphics and transitions from this video. Show me a style preview."],
    ["story-direction","Finished edit",`Turn ${project ? "“"+project.name+"”" : "my finished edit"} into a private style. Show me what you’d keep.`],
    ["pack-author","Your own idea","Create a style for my tutorials with warm colours, full-screen demos and quiet transitions. Show me a sample."],
  ];
  return <section className="lib-request">
    {close&&<button onClick={close}>← Back</button>}
    <h3>{close?"Create a style":"Create your first style"}</h3>
    <h4>Try asking your agent</h4>
    {sources.map(([icon,label,example])=><div className="lib-example" key={icon}>
      <LibraryIcon name={icon}/><div><strong>{label}</strong><p>“{example}”</p></div>
    </div>)}
    {connectAgent&&<button className="primary" onClick={connectAgent}>Connect an agent</button>}
  </section>;
}

export type StyleBrowse={ query?:string; page?:number };
type Props={
  workspace:string;onCopy:(item:LibraryItem)=>void;onUse:(digest:string)=>void;onMedia:(item:LibraryItem)=>void;working:boolean;
  browse:StyleBrowse;setBrowse:(state:StyleBrowse)=>void;item:LibraryItem;project:Project|null;onState:(v:any)=>void;open:(i:LibraryItem)=>void;onFile:(path:string)=>void;tab:string;setTab:(tab:string)=>void};
export function StyleDetail({workspace,onCopy,onUse,onMedia,working,browse,setBrowse,item,project,onState,open,onFile,tab,setTab}:Props){
  const [style,setStyle]=useState<any>(null),[items,setItems]=useState<LibraryItem[]>([]),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [attempt,retry]=useState(0),[copy,setCopy]=useState("Copy style reference");
  const [copyName,setCopyName]=useState<string|null>(null);
  async function duplicate(){
    setBusy(true);setError("");
    try {
      const {id}=await window.nami.call("libraryCopyStyle",{workspace,id:item.id,digest:style.digest,name:copyName});
      const copy=await window.nami.call("libraryStyle",{id});
      onCopy(copy.item);
    }catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  useEffect(()=>{
    let live=true;
    async function read(){
      const detail=await window.nami.call("libraryStyle",{id:item.id});
      const members:LibraryItem[]=[];
      const readPages=async(filter:object)=>{
        let cursor:number|undefined=0;
        do {
          const page:LibraryListing=await window.nami.call("libraryList",{...filter,cursor,limit:200});
          if(!live)return;
          members.push(...page.items);
          cursor=page.nextCursor;
        }while(cursor!==undefined);
      };
      await readPages({styleId:item.id});
      const related=detail.pack?.members.filter((m:LibraryItem)=>!members.some(i=>i.id===m.id));
      if(related?.length)await readPages({itemIds:related.map((m:LibraryItem)=>m.id)});
      if(live){
        const order=new Map<string,number>(detail.pack?.members.map((m:LibraryItem,i:number)=>[m.id,i]));
        setStyle(detail);
        setItems(members.sort((a,b)=>(order.get(a.id)??order.size)-(order.get(b.id)??order.size)));
      }
    }
    setError("");
    read().catch(e=>{if(live)setError(errorText(e));});
    return ()=>{live=false;};
  },[item.id,attempt]);
  const graphics=items.filter(i=>i.kind==="graphic"&&i.native);
  const skills=items.filter(i=>i.kind==="instruction");
  const assets=items.filter(i=>i.kind!=="style"&&i.kind!=="instruction");
  const otherFiles=style?.files.filter((f:{role:string;path:string})=>!["guide","manifest"].includes(f.role)&&!assets.some(i=>i.path===f.path))??[];
  const preview=stylePreview(graphics);
  const groups:Record<string,LibraryItem[]>={
    Scenes:assets.filter(i=>i.kind==="scene"||i.kind==="graphic"&&i.native&&!i.tags.includes("transition")),
    Look:[],
    Sounds:assets.filter(isAudio),
    "Agent instructions":skills,
    Transitions:graphics.filter(i=>i.tags.includes("transition")),
    Assets:assets.filter(i=>i.kind==="material"&&!isAudio(i)||i.kind==="graphic"&&!i.native)
  };
  const sections=Object.keys(groups).filter(k=>k==="Look"||groups[k].length||(k==="Assets"&&otherFiles.length));
  const active=sections.includes(tab)?tab:sections[0];
  const group=groups[active];
  const found=group.filter(i=>i.name.toLowerCase().includes((browse.query||"").trim().toLowerCase()));
  const pageSize=12,from=(browse.page||0)*pageSize;
  const current=project?.library?.style;
  async function applyScreen(){
    if(!project||!style)return;
    setBusy(true);setError("");
    try {
      onState(await window.nami.call("edit",{revision:project.revision,command:screenLookCommand(style.parts.screenLook,{styleId:item.itemId,version:item.version||"0.0.0"})}));
    }catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  if(!style)return error?<div role="alert">{error} <button onClick={()=>retry(v=>v+1)}>Retry</button></div>:<p>Reading style…</p>;
  const isCurrent=!!current && current.ref.digest===style.digest && current.ref.itemId===item.itemId
    && current.ref.collectionId===item.collectionId.slice(item.rootId.length+1) && current.ref.version===(item.version||"0.0.0");
  const required=item.inputs?.filter(i=>i.required)??[];
  const optional=item.inputs?.filter(i=>!i.required)??[];
  const canCopy=item.version && item.path.endsWith(".json") && !style.pack?.members.some((m:LibraryItem)=>m.kind==="scene"||!m.id.startsWith(item.collectionId+":"));
  const example=item.previewPath;
  const main=preview?<><GraphicDetail previewOnly key={preview.id} item={preview} project={null} start={0} trackId="" onAdded={onState} onFile={onFile}/>
        <div className="library-browser-actions">
          <button onClick={()=>open(preview)}>{preview.name} →</button>
        </div></>:<div className="lib-guide"><h4>Style guide</h4><pre>{style.text}</pre></div>;
  return <>
    <div className={"library-style-detail"+((example?item.aspect:preview?.aspect)==="portrait"?" lib-vertical":"")}>
      <div className="library-preview-column">
        {example?<StyleFilm item={item}>{main}</StyleFilm>:main}
      </div>
      <div className="lib-summary">
        <h2>{item.name}</h2>
        {item.description&&<p>{item.description}</p>}
        {!!item.inputs?.length&&<div className="lib-needs">
          <h4>What you need</h4>
          {required.map((r,i)=><p key={i}>{r.label}</p>)}
          {!!optional.length&&<p className="lib-optional">Optional · {optional.map(r=>r.label).join(" · ")}</p>}
        </div>}
        {copyName===null?<div className="library-browser-actions">
          <button className="primary" disabled={busy||working||isCurrent} onClick={()=>onUse(style.digest)}>{isCurrent?"Current style":"Use this style"}</button>
          {canCopy&&<button disabled={busy||working} onClick={()=>setCopyName((item.name+" copy").slice(0,100))}>Make a copy</button>}
          {project&&style.parts?.screenLook&&<button disabled={busy} onClick={()=>void applyScreen()}>Use screen look</button>}
        </div>:<form className="library-browser-actions" onSubmit={e=>{e.preventDefault();void duplicate();}}>
          <input autoFocus aria-label="New style name" value={copyName} maxLength={100} onChange={e=>setCopyName(e.target.value)}/>
          <button className="primary" disabled={busy||!copyName.trim()}>Save copy</button>
          <button type="button" disabled={busy} onClick={()=>setCopyName(null)}>Cancel</button>
        </form>}
        {error&&<p role="alert">{error}</p>}
      </div>
    </div>
    <div className="lib-parts">
      <div className="lib-tabs">{sections.map(k=><button key={k} aria-pressed={active===k} onClick={()=>{setTab(k);setBrowse({});}}>{k}{!!groups[k].length&&<small>{groups[k].length}</small>}</button>)}</div>
      {active==="Look"?<>
        <pre className="lib-prose">{style.text}</pre>
        <details><summary>Inspect files and versions</summary>
          <p>{item.name}{item.version&&" · "+item.version}</p>
          <button onClick={async()=>{try{await navigator.clipboard.writeText(JSON.stringify({id:item.id,version:item.version}));setCopy("Copied");}catch{setCopy(item.id);}}}>{copy}</button>
          {style.pack?.members.map((m:LibraryItem)=><p key={m.id}>{m.name} · {m.version}</p>)}
          <button onClick={()=>onFile(item.contentPath||item.path)}>Open source</button>
        </details></>:<>
        {group.length>pageSize&&<div className="lib-pagination">
          <input type="search" aria-label={"Search "+active} placeholder={"Search "+active.toLowerCase()} value={browse.query||""} onChange={e=>setBrowse({query:e.target.value})}/>
          {found.length>0&&<span>{from+1}–{Math.min(found.length,from+pageSize)} of {found.length}</span>}
          <button aria-label="Previous page" disabled={!from} onClick={()=>setBrowse({...browse,page:from/pageSize-1})}>←</button>
          <button aria-label="Next page" disabled={from+pageSize>=found.length} onClick={()=>setBrowse({...browse,page:from/pageSize+1})}>→</button>
        </div>}
        <div className="lib-samples">
          {found.slice(from,from+pageSize).map(i=>i.native?
            <button className="lib-sample" key={i.id} aria-pressed={!example&&preview===i} onClick={()=>open(i)}>
              <Poster item={i}><LibraryCover item={i}/></Poster><span>{i.name}</span>
            </button>:
            <div className="lib-sample-row" key={i.id}>
              <button className="lib-row" onClick={()=>open(i)}><LibraryIcon name={isAudio(i)?"motion-sound":i.itemId}/>{isAudio(i)?audioName(i.name):i.name} →</button>
              {isAudio(i)&&<><Waveform item={i}/><button disabled={working} onClick={()=>onMedia(i)}>＋ Add</button></>}
            </div>)}
          {!found.length&&browse.query&&<p>No matches</p>}
        </div>
        {active==="Assets"&&otherFiles.map((f:{path:string;role:string})=><div key={f.path}>
          <button className="lib-row" onClick={()=>onFile(f.path)}>{f.path.split("/").at(-1)}</button>
          {f.role==="audio"&&<Waveform item={{...item,path:f.path,kind:"material",name:f.path.split("/").at(-1)!}}/>}</div>)}
      </>}
    </div>
  </>;
}
