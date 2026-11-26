import { CommunityLibrary } from "./library-community";
import type { Project } from "../../../packages/project-core";
import { LibraryCover, GraphicDetail, StyleDetail } from "./library-visuals";
import { InstructionDetail, InstructionEditor, ProjectInstructions } from "./library-instructions";
import React, { useEffect, useRef, useState } from "react";
import type { ItemKind, LibraryListing, LibraryItem, LibraryFileResult } from "../../../packages/motion/catalogue";
import { useDialogFocus } from "./dialog-focus";
import "./library-browser.css";
const labels: Record<ItemKind,string> = {style:"Styles",graphic:"Graphics",scene:"Scene templates",instruction:"Instructions",material:"Materials"};
const itemLabels: Record<ItemKind,string> = {style:"Style",graphic:"Graphic",scene:"Scene template",instruction:"Instruction",material:"Material"};
const empty: LibraryListing = {roots:[],collections:[],items:[],total:0,styles:[]};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method 'nami:call': (?:Error: )?/, "");
export function LibraryBrowser({onClose,onState,onAdded,project,start,trackId}:{onClose:()=>void;onState:(state:any)=>void;onAdded:(state:any)=>void;project:Project|null;start:number;trackId:string}) {
  const dialog=useRef<HTMLDivElement>(null);
  useDialogFocus(dialog,true);
  const [readRules,setReadRules]=useState(false);
  const [editing,setEditing]=useState<{source:any|null}|null>(null);
  const [saved,setSaved]=useState(false);
  const defaultStyleApplied=useRef(false);

  const [view,setView]=useState<"library"|"folders"|"files"|"community">("library");
  const [listing,setListing]=useState<LibraryListing>(empty), [error,setError]=useState(""), [loading,setLoading]=useState(false);
  const [query,setQuery]=useState(""), [kind,setKind]=useState(""), [styleId,setStyle]=useState(""), [aspect,setAspect]=useState(""), [collectionId,setCollection]=useState("");
  const [cursor,setCursor]=useState(0),[generation,setGeneration]=useState(0),[selected,setSelected]=useState<LibraryItem|null>(null);
  const [fileRoot,setFileRoot]=useState(""),[filePath,setFilePath]=useState(""),[file,setFile]=useState<LibraryFileResult|null>(null);
  const [working,setWorking]=useState(false);
  const [connecting,setConnecting]=useState(false),[folderPath,setFolderPath]=useState(""),[locateId,setLocateId]=useState("");
  const detail=useRef<HTMLElement>(null);
  useEffect(()=>{if(detail.current?.parentElement)detail.current.parentElement.scrollTop=0;},[selected,readRules,editing]);
  useEffect(()=>{setCursor(0);setSelected(null);},[query,kind,styleId,aspect,collectionId]);
  useEffect(()=>{
    let live=true; setLoading(true); setError("");
    const timer=setTimeout(()=>{
      window.nami.call("libraryList",{query,kind,styleId,aspect,collectionId,cursor}).then(v=>{if(live){setListing(v);if(!defaultStyleApplied.current){defaultStyleApplied.current=true;const ref=project?.library?.style?.ref;if(ref){const matches=v.styles.filter((s: {id:string})=>s.id.slice(s.id.indexOf(":")+1)===`${ref.collectionId}:${ref.itemId}`);if(matches.length===1)setStyle(matches[0].id);}}}}).catch(e=>{if(live)setError(message(e));}).finally(()=>{if(live)setLoading(false);});
    },120);
    return()=>{live=false;clearTimeout(timer);};
  },[query,kind,styleId,aspect,collectionId,cursor,generation]);
  useEffect(()=>{
    if(view!=="files" || !fileRoot)return;
    let live=true;setFile(null);setError("");setLoading(true);
    window.nami.call("libraryGet",{rootId:fileRoot,path:filePath}).then(v=>{if(live)setFile(v);}).catch(e=>{if(live)setError(message(e));}).finally(()=>{if(live)setLoading(false);});
    return()=>{live=false;};
  },[view,fileRoot,filePath,generation]);
  useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!working){e.stopPropagation();onClose();}};document.addEventListener("keydown",key);return()=>document.removeEventListener("keydown",key);},[onClose,working]);
  async function action(method:string,args?:any) {setWorking(true);setError("");try {onState(await window.nami.call(method,args));setGeneration(v=>v+1);setConnecting(false);setFolderPath("");setLocateId("");}catch(e){setError(message(e));}finally{setWorking(false);}}
  function openFile(rootId:string,path:string){setFileRoot(rootId);setFilePath(path);setView("files");}
  const collection=listing.collections.find(c=>c.id===collectionId);
  const filters=!!(query||kind||styleId||aspect);
  return <div className="library-backdrop"><div className="library-browser" ref={dialog} role="dialog" aria-modal="true" aria-labelledby="library-title">
    <header><div><h2 id="library-title">My Library</h2><p>Your styles, graphics and instructions</p></div><button onClick={onClose} disabled={working} aria-label="Close library">×</button></header>
    <nav aria-label="Library views"><button aria-pressed={view==="library"} onClick={()=>{setView("library");setEditing(null);}}>My Library</button><button aria-pressed={view==="community"} onClick={()=>{setView("community");setEditing(null);}}>Community</button><button aria-pressed={view==="folders"} onClick={()=>{setView("folders");setEditing(null);}}>Connected folders</button>{view==="files"&&<button aria-pressed="true">Files</button>}<button className="library-connect-action" disabled={working} onClick={()=>{setLocateId("");setFolderPath("");setConnecting(v=>!v);}}>＋ Connect folder</button></nav>
    {connecting&&<form className="library-folder-entry" onSubmit={e=>{e.preventDefault();if(folderPath.trim())void action(locateId?"libraryFolders":"library",locateId?{action:"locate",id:locateId,path:folderPath}:{path:folderPath});}}><label>Folder path<input autoFocus value={folderPath} onChange={e=>setFolderPath(e.target.value)} placeholder="Paste a folder location" disabled={working}/></label><button type="submit" disabled={working||!folderPath.trim()}>{locateId?"Locate":"Connect"}</button><button type="button" disabled={working} onClick={()=>void action(locateId?"libraryFolders":"library",locateId?{action:"locate",id:locateId}:undefined)}>Browse…</button><button type="button" disabled={working} onClick={()=>setConnecting(false)}>Cancel</button></form>}
    {error&&<div className="library-error" role="alert"><span>{error}</span><button disabled={working} onClick={()=>setGeneration(v=>v+1)}>Retry</button></div>}
    {view==="community" ? <CommunityLibrary onLibrary={()=>{setView("library");setCollection("");setKind("");setStyle("");setQuery("");setGeneration(v=>v+1);}}/> : editing ? <div className="library-body"><section ref={detail}><InstructionEditor source={editing.source} onCancel={()=>setEditing(null)} onSaved={()=>{setEditing(null);setSelected(null);setReadRules(false);setView("library");setStyle("");setKind("instruction");setSaved(true);setGeneration(v=>v+1);}}/></section></div> : view==="folders" ? <div className="library-body">
      <div className="library-section-intro"><h3>Connected folders</h3><p>Connect each folder once. Your original files stay where they are.</p></div>
      {!listing.roots.length&&<div className="library-empty">No folders connected yet. Connect a folder to browse its contents.</div>}
      {listing.roots.map(root=><article className="library-root" key={root.id}><div><h4>{root.name}</h4><p className="library-path">{root.path}</p><p>{!root.available?root.issue:root.hidden?"Hidden from My Library":"Connected"}</p></div><div className="library-browser-actions"><button disabled={!root.available} onClick={()=>openFile(root.id,"")}>Files</button><button disabled={working} onClick={()=>{setLocateId(root.id);setFolderPath(root.path);setConnecting(true);}}>Locate</button><button disabled={working} onClick={()=>void action("libraryFolders",{action:"retry",id:root.id})}>Retry</button><button disabled={working} onClick={()=>void action("libraryFolders",{action:root.hidden?"show":"hide",id:root.id})}>{root.hidden?"Show":"Hide"}</button><button disabled={working} onClick={()=>void action("libraryFolders",{action:"disconnect",id:root.id})}>Disconnect</button></div></article>)}
    </div> : view==="files" ? <div className="library-body library-file-view">
      <div className="library-file-toolbar"><h3>{listing.roots.find(r=>r.id===fileRoot)?.name}</h3><div className="library-browser-actions"><button onClick={()=>setView("library")}>← Library</button><button disabled={!filePath} onClick={()=>setFilePath(filePath.split("/").slice(0,-1).join("/"))}>↑ Up</button></div></div>
      <nav aria-label="Folder path" className="library-breadcrumb"><button onClick={()=>setFilePath("")}>Folder</button>{filePath.split("/").filter(Boolean).map((part,i)=><React.Fragment key={i}><span>/</span><button onClick={()=>setFilePath(filePath.split("/").slice(0,i+1).join("/"))}>{part}</button></React.Fragment>)}</nav>
      {loading&&<p role="status">Opening files…</p>}
      {file?.files&&<div className="library-file-list">{file.files.map(f=><button key={f.path} disabled={!!f.issue} title={f.issue||f.name} onClick={()=>setFilePath(f.path)}><span aria-hidden="true">{f.directory?"▸":"·"}</span><span>{f.name}</span><small>{f.issue || (f.directory?"Folder":`${Math.ceil(f.bytes/1024)} KB`)}</small></button>)}{!file.files.length&&<p>This folder is empty.</p>}</div>}
      {file?.text!==undefined&&<pre tabIndex={0} aria-label="File contents">{file.text}</pre>}
      {file?.mediaKind==="image"&&<img className="library-media" src={file.media} alt={file.path}/>}
      {file?.mediaKind==="audio"&&<audio controls src={file.media}/>}
      {file?.mediaKind==="video"&&<video className="library-media" controls src={file.media}/>}
      {file?.issue&&<p className="library-empty">{file.issue}</p>}
    </div> : <>
      {!selected&&!readRules&&<div className="library-filters"><label className="library-search">Search<input type="search" placeholder="Names, descriptions or tags" value={query} onChange={e=>setQuery(e.target.value)}/></label><label>Type<select value={kind} onChange={e=>setKind(e.target.value)}><option value="">Everything</option>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>Style<select value={styleId} onChange={e=>setStyle(e.target.value)}><option value="">All styles</option>{listing.styles.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Format<select value={aspect} onChange={e=>setAspect(e.target.value)}><option value="">All formats</option><option value="landscape">Landscape</option><option value="portrait">Portrait</option><option value="square">Square</option></select></label>{filters&&<button onClick={()=>{setQuery("");setKind("");setStyle("");setAspect("");}}>Clear filters</button>}</div>}
      {project&&<div className="library-project-style"><span>{project.library?.style?<>Style <strong>{project.library.style.name}</strong> · </>:null}{project.library?.instructions?.length||0} {(project.library?.instructions?.length||0)===1?"instruction":"instructions"} selected</span><button onClick={()=>{setReadRules(v=>!v);setSelected(null);}}>{readRules?"Back to library":"Project context"}</button>{project.library?.style&&<button disabled={working} onClick={()=>{setStyle("");void action("selectGuidance",{projectId:project.id,revision:project.revision,style:null});}}>Clear style</button>}</div>}
      <div className="library-body">
        {readRules&&project?<ProjectInstructions project={project} onState={onState}/>:selected?<section ref={detail} className="library-item-page">
          <div className="library-detail-heading"><div className="library-section-intro"><span className="library-kind">{itemLabels[selected.kind]}</span><h3>{selected.name}</h3>{selected.description&&<p>{selected.description}</p>}</div><button onClick={()=>setSelected(null)}>← Back to library</button></div>
          {selected.kind==="graphic"&&selected.native?<GraphicDetail key={selected.id} item={selected} project={project} start={start} trackId={trackId} onAdded={onAdded} onFile={path=>openFile(selected.rootId,path)}/>:selected.kind==="style"?<StyleDetail key={selected.id} item={selected} project={project} onState={v=>{onState(v);setStyle(selected.id);}} onGraphic={setSelected} onBrowse={()=>{setStyle(selected.id);setKind("graphic");setSelected(null);}} onFile={path=>openFile(selected.rootId,path)}/>:selected.kind==="instruction"?<InstructionDetail key={selected.id} item={selected} project={project} onState={onState} onEdit={source=>setEditing({source})} onFile={path=>openFile(selected.rootId,path)}/>:<div className="library-item-detail"><p>{selected.compatibility}</p><div className="library-item-meta">{selected.version&&<span>Version {selected.version}</span>}</div><div className="library-browser-actions"><button onClick={()=>openFile(selected.rootId,selected.contentPath||selected.path)}>Open file</button><button onClick={()=>openFile(selected.rootId,selected.path.split("/").slice(0,-1).join("/"))}>Browse related files</button></div></div>}
        </section>:<>
        {!!listing.roots.filter(r=>!r.available).length&&<div className="library-error"><span>Some connected folders are unavailable.</span><button onClick={()=>setView("folders")}>Manage folders</button></div>}
        {collection ? <div className="library-collection-heading"><button onClick={()=>setCollection("")}>← All collections</button><div className="library-section-intro"><h3>{collection.name}</h3>{collection.description&&<p>{collection.description}</p>}</div>{collection.issues.map((issue,i)=><p role="alert" key={i}>{issue}</p>)}<div className="library-collection-sections" aria-label="Collection sections"><button aria-pressed={!kind} onClick={()=>setKind("")}>All</button>{(Object.keys(labels) as ItemKind[]).filter(k=>collection.kinds.includes(k)).map(k=><button key={k} aria-pressed={kind===k} onClick={()=>setKind(k)}>{labels[k]}</button>)}<button onClick={()=>openFile(collection.rootId,collection.path)}>Files</button></div></div> : !filters && <><h3>Collections</h3><div className="library-grid library-collection-grid">{listing.collections.map(c=><button className="library-tile" key={c.id} onClick={()=>setCollection(c.id)}><LibraryCover collectionId={c.id}/><span className="library-kind">Collection</span><strong>{c.name}</strong><span className="library-description">{c.description || "Browse styles, instructions and files"}</span>{!!c.issues.length&&<span>Some items need attention</span>}</button>)}</div></>}
        <div className="library-results-heading"><h3>{collection?"Contents":"All items"}</h3><span role="status">{loading?"Loading…":`${listing.total} ${listing.total===1?"item":"items"}`}</span><button className="instruction-new" onClick={()=>{setSaved(false);setEditing({source:null});}}>＋ New instructions</button></div>{saved&&<p className="library-save-status" role="status">Instructions saved to your library.</p>}
        {!loading&&!listing.total&&<div className="library-empty">{filters?"No items match these filters.":listing.roots.length?"No indexed items here yet. Browse the collection’s files to see its materials.":"Connect a folder to bring your styles, graphics and instructions together."}</div>}
        <div className="library-grid">{listing.items.map(i=><button className="library-tile" key={i.id} onClick={()=>setSelected(i)} aria-pressed={false}><LibraryCover item={i}/><span className="library-kind">{itemLabels[i.kind]}</span><strong>{i.name}</strong><span className="library-description">{i.description || i.compatibility}</span>{(i.tags.length>0||i.styles.length>0)&&<span className="library-tags">{[...new Set([...i.styles.map(id=>listing.styles.find(s=>s.id===id)?.name).filter(Boolean),...i.tags])].join(" · ")}</span>}</button>)}</div>
        {(cursor>0||listing.nextCursor!==undefined)&&<div className="library-pagination"><button disabled={cursor===0||loading} onClick={()=>setCursor(Math.max(0,cursor-50))}>Previous</button><span>{cursor+1}–{Math.min(cursor+50,listing.total)} of {listing.total}</span><button disabled={listing.nextCursor===undefined||loading} onClick={()=>setCursor(listing.nextCursor!)}>Next</button></div>}
        </>}
      </div>
    </>}
  </div></div>;
}
