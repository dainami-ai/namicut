import React, { useEffect, useState } from "react";
import type { Project } from "../../../packages/project-core";
import type { LibraryItem, LibraryListing } from "../../../packages/motion/catalogue";
import { screenLookCommand } from "../../../packages/project-core/screen-look";
import { GraphicDetail, LibraryCover, stylePreview } from "./library-visuals";
import { isAudio, LibraryIcon, StyleFilm, Waveform } from "./library-cards";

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

export type StyleBrowse={ preview?:string; query?:string; page?:number };
type Props={browse:StyleBrowse;setBrowse:(state:StyleBrowse)=>void;item:LibraryItem;project:Project|null;onState:(v:any)=>void;open:(i:LibraryItem)=>void;onFile:(path:string)=>void;tab:string;setTab:(tab:string)=>void};
export function StyleDetail({browse,setBrowse,item,project,onState,open,onFile,tab,setTab}:Props){
  const [style,setStyle]=useState<any>(null),[items,setItems]=useState<LibraryItem[]>([]),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [attempt,retry]=useState(0),[copy,setCopy]=useState("Copy style reference");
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
  const cover=stylePreview(graphics);
  const preview=graphics.find(i=>i.id===browse.preview)??cover;
  const groups:Record<string,LibraryItem[]>={
    Scenes:assets.filter(i=>i.kind==="scene"||i.kind==="graphic"&&i.native&&i.tags.includes("scene")),
    Graphics:assets.filter(i=>i.kind==="graphic"&&(!i.native||!i.tags.some(t=>["scene","transition","reel"].includes(t)))),
    Transitions:graphics.filter(i=>i.tags.includes("transition")),
    Sounds:assets.filter(isAudio),
    Assets:assets.filter(i=>i.kind==="material"&&!isAudio(i)),
    Skills:skills
  };
  const sections=Object.keys(groups).filter(k=>groups[k].length||(k==="Assets"&&otherFiles.length));
  const active=tab==="Overview"?sections[0]:tab;
  const group=groups[active]??[];
  const found=group.filter(i=>i.name.toLowerCase().includes((browse.query||"").trim().toLowerCase()));
  const from=(browse.page||0)*6;
  const current=project?.library?.style;
  async function apply(screen=false){
    if(!project||!style)return;
    setBusy(true);setError("");
    try {
      onState(screen?await window.nami.call("edit",{revision:project.revision,command:screenLookCommand(style.parts.screenLook,{styleId:item.itemId,version:item.version||"0.0.0"})}):
        await window.nami.call("selectGuidance",{projectId:project.id,revision:project.revision,style:item.id,styleDigest:style.digest}));
    }catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  if(!style)return error?<div role="alert">{error} <button onClick={()=>retry(v=>v+1)}>Retry</button></div>:<p>Reading style…</p>;
  const isCurrent=!!current && current.ref.digest===style.digest && current.ref.itemId===item.itemId
    && current.ref.collectionId===item.collectionId.slice(item.rootId.length+1) && current.ref.version===(item.version||"0.0.0");
  const showRules=active==="Editing rules"||!sections.length;
  const example=item.previewPath&&!browse.preview;
  const main=preview?<><GraphicDetail previewOnly key={preview.id} item={preview} project={null} start={0} trackId="" onAdded={onState} onFile={onFile}/>
        <div className="library-browser-actions">
          <button onClick={()=>open(preview)}>{preview.name} →</button>
          {browse.preview&&(item.previewPath||preview!==cover)&&<button onClick={()=>setBrowse({...browse,preview:undefined})}>Style preview</button>}
        </div></>:<div className="lib-guide"><h4>Style guide</h4><pre>{style.text}</pre></div>;
  return <div className={"library-style-detail"+((example?item.aspect:preview?.aspect)==="portrait"?" lib-vertical":"")}>
    <div className="library-preview-column">
      {example?<StyleFilm item={item}>{main}</StyleFilm>:main}
    </div>
    <div className="lib-parts">
      {project&&<div className="library-browser-actions"><button className="primary" disabled={busy||isCurrent} onClick={()=>apply()}>{isCurrent?"Current style":"Use this style"}</button>
        {style.parts?.screenLook&&<button disabled={busy} onClick={()=>apply(true)}>Use screen look</button>}</div>}
      {(preview||example)&&!showRules&&<p className="lib-prose">{!browse.preview?style.text:preview?.description||preview?.name}</p>}
      <div className="lib-tabs">{[...sections,"Editing rules"].map(k=><button key={k} aria-pressed={(active||"Editing rules")===k} onClick={()=>{setTab(k);setBrowse({preview:browse.preview});}}>{k}</button>)}</div>
      {showRules?<>{(preview||example)&&<pre className="lib-prose">{style.text}</pre>}
        {skills.map(i=><button key={i.id} className="lib-row" onClick={()=>open(i)}>{i.name} →</button>)}
        <details><summary>Inspect files and versions</summary>
          <p>{item.name}{item.version&&" · "+item.version}</p>
          <button onClick={async()=>{try{await navigator.clipboard.writeText(JSON.stringify({id:item.id,version:item.version}));setCopy("Copied");}catch{setCopy(item.id);}}}>{copy}</button>
          {style.pack?.members.map((m:LibraryItem)=><p key={m.id}>{m.name} · {m.version}</p>)}
          <button onClick={()=>onFile(item.contentPath||item.path)}>Open source</button>
        </details></>:<>
        {group.length>6&&<div className="lib-pagination">
          <input type="search" aria-label={"Search "+active} placeholder={"Search "+active.toLowerCase()} value={browse.query||""} onChange={e=>setBrowse({preview:browse.preview,query:e.target.value})}/>
          {found.length>0&&<span>{from+1}–{Math.min(found.length,from+6)} of {found.length}</span>}
          <button aria-label="Previous page" disabled={!from} onClick={()=>setBrowse({...browse,page:from/6-1})}>←</button>
          <button aria-label="Next page" disabled={from+6>=found.length} onClick={()=>setBrowse({...browse,page:from/6+1})}>→</button>
        </div>}
        <div className="lib-samples">
          {found.slice(from,from+6).map(i=>i.native?
            <button className="lib-sample" key={i.id} aria-pressed={!example&&preview===i} onClick={()=>setBrowse({...browse,preview:i.id})}>
              <LibraryCover item={i}/><span>{i.name}</span>
            </button>:
            <div className="lib-sample-row" key={i.id}>
              <button className="lib-row" onClick={()=>open(i)}><LibraryIcon name={isAudio(i)?"motion-sound":i.itemId}/>{i.name} →</button>
              {isAudio(i)&&<Waveform item={i}/>}
            </div>)}
          {!found.length&&browse.query&&<p>No matches</p>}
        </div>
        {active==="Assets"&&otherFiles.map((f:{path:string;role:string})=><div key={f.path}>
          <button className="lib-row" onClick={()=>onFile(f.path)}>{f.path.split("/").at(-1)}</button>
          {f.role==="audio"&&<Waveform item={{...item,path:f.path,kind:"material",name:f.path.split("/").at(-1)!}}/>}</div>)}
      </>}
      {error&&<p role="alert">{error}</p>}
    </div>
  </div>;
}
