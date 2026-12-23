import { CommunityLibrary } from "./library-community";
import type { Project } from "../../../packages/project-core";
import { LocalMedia, ItemCard, LibraryIcon, Waveform, isAudio, useFavorites } from "./library-cards";
import { StyleDetail, AgentRequest, type StyleBrowse } from "./library-style";
import { GraphicDetail } from "./library-visuals";
import { InstructionDetail, InstructionEditor, ProjectInstructions } from "./library-instructions";
import React, { useEffect, useRef, useState } from "react";
import type { ItemKind, LibraryListing, LibraryItem, LibraryFileResult } from "../../../packages/motion/catalogue";
import { useDialogFocus } from "./dialog-focus";
import "./library-browser.css";
const labels: Record<ItemKind,string> = {style:"Styles",graphic:"Graphics",scene:"Scenes",instruction:"Skills",material:"Assets"};

const empty: LibraryListing = {roots:[],collections:[],items:[],total:0,styles:[]};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method 'nami:call': (?:Error: )?/, "");
export function LibraryBrowser({embedded=false,suspended,initialStyles,initialContext,connectAgent,workspace,onClose,onState,onAdded,project,start,trackId}: {embedded?:boolean;suspended?:boolean;initialStyles?:string[];initialContext?:boolean;connectAgent?:()=>void;workspace:string;onClose:()=>void;onState:(state:any)=>void;onAdded:(state:any)=>void;project:Project|null;start:number;trackId:string}) {
  const dialog=useRef<HTMLDivElement>(null);
  useDialogFocus(dialog,!embedded);
  const book=useFavorites("namicut.library.favorites."+workspace);
  const [favorites,toggleFavorites]=useState(false),[request,setRequest]=useState(false);
  const [parent,setParent]=useState<LibraryItem|null>(null),[tab,setTab]=useState("Overview");
  const [browse,setBrowse]=useState<StyleBrowse>({});
  const grid=useRef<HTMLDivElement>(null),scroll=useRef(0);
  const search=useRef<HTMLInputElement>(null);
  const [options,setOptions]=useState(false);

  const [readRules,setReadRules]=useState(!!initialContext);
  const [shortlist,setShortlist]=useState(initialStyles?.length ? initialStyles : undefined);
  const [editing,setEditing]=useState<{source:any|null}|null>(null);
  const [saved,setSaved]=useState(false);
  const defaultStyleApplied=useRef(false);

  const [view,setView]=useState<"library"|"folders"|"files"|"community">("library");
  const [listing,setListing]=useState<LibraryListing>(empty), [error,setError]=useState(""), [loading,setLoading]=useState(true);
  const [query,setQuery]=useState(""), [kind,setKind]=useState(initialStyles ? "style" : ""), [styleId,setStyle]=useState(""), [aspect,setAspect]=useState(""), [collectionId,setCollection]=useState("");
  const [cursor,setCursor]=useState(0),[generation,setGeneration]=useState(0),[selected,setSelected]=useState<LibraryItem|null>(null);
  const [fileRoot,setFileRoot]=useState(""),[filePath,setFilePath]=useState(""),[file,setFile]=useState<LibraryFileResult|null>(null);
  const [working,setWorking]=useState(false);
  const [connecting,setConnecting]=useState(false),[folderPath,setFolderPath]=useState(""),[locateId,setLocateId]=useState("");
  const detail=useRef<HTMLElement>(null);
  const visibleStyle = view==="library" && !readRules && !request && selected?.kind==="style" ? selected.id : undefined;
  useEffect(()=>{
    if(suspended)return;
    const report=(open:boolean)=>window.nami.call("libraryView",{
      workspace,open,styleId:visibleStyle,editing:!!editing||connecting||working,
    }).catch(()=>{});
    void report(true);
    return ()=>{void report(false);};
  },[workspace,suspended,visibleStyle,editing,connecting,working]);
  useEffect(()=>{
    if(detail.current?.parentElement){
      detail.current.parentElement.scrollTop=0;
      detail.current.focus({preventScroll:true});
    }
  },[selected,readRules,editing,request,view]);
  useEffect(()=>{setCursor(0);setSelected(null);setParent(null);scroll.current=0;},[query,kind,styleId,aspect,collectionId,favorites]);
  useEffect(()=>{
    let live=true; setLoading(true); setError("");
    const timer=setTimeout(()=>{
      window.nami.call("libraryList",{query,kind:kind==="audio"?"material":kind,styleId,aspect,collectionId,cursor,
        ...(shortlist?{itemIds:favorites?shortlist.filter(id=>book.saved.includes(id)):shortlist}:favorites?{itemIds:book.saved}:{}),...(kind==="audio"||kind==="material"?{audio:kind==="audio"}:{})}).then(v=>{if(live){setListing(v);if(!defaultStyleApplied.current){defaultStyleApplied.current=true;
        if(initialStyles){
          if(initialStyles.length===1 && v.items[0]?.id===initialStyles[0])setSelected(v.items[0]);
          return;
        }
        const ref=project?.library?.style?.ref;if(ref){const matches=v.styles.filter((s: {id:string})=>s.id.slice(s.id.indexOf(":")+1)===`${ref.collectionId}:${ref.itemId}`);if(matches.length===1)setStyle(matches[0].id);}}}}).catch(e=>{if(live)setError(message(e));}).finally(()=>{if(live)setLoading(false);});
    },120);
    return()=>{live=false;clearTimeout(timer);};
  },[query,kind,styleId,aspect,collectionId,cursor,generation,favorites,favorites?book.saved:null,shortlist]);
  useEffect(()=>{
    if(view!=="files" || !fileRoot)return;
    let live=true;setFile(null);setError("");setLoading(true);
    window.nami.call("libraryGet",{rootId:fileRoot,path:filePath}).then(v=>{if(live)setFile(v);}).catch(e=>{if(live)setError(message(e));}).finally(()=>{if(live)setLoading(false);});
    return()=>{live=false;};
  },[view,fileRoot,filePath,generation]);
  function back(){
    if(request)setRequest(false);
    else if(view==="files")setView("library");
    else if(selected){
      if(!parent)requestAnimationFrame(()=>grid.current?.querySelector<HTMLButtonElement>('[data-item="'+CSS.escape(selected.id)+'"]')?.focus({preventScroll:true}));
      if(!parent && shortlist?.length===1)setShortlist(undefined);
      setSelected(parent);setParent(null);
    }
    else if(readRules)setReadRules(false);
    else onClose();
  }
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(suspended)return;
      if(embedded&&e.target instanceof Node&&!dialog.current?.contains(e.target))return;
      if(e.key==="Escape"&&!working&&!editing&&!e.defaultPrevented){
        e.stopPropagation();
        if(connecting)setConnecting(false);else back();
      }
      if((e.metaKey||e.ctrlKey)&&e.key==="f"&&search.current){e.preventDefault();search.current.focus();}
    };
    document.addEventListener("keydown",key);
    return()=>document.removeEventListener("keydown",key);
  });
  React.useLayoutEffect(()=>{
    if(!selected&&view==="library"&&grid.current&&!readRules&&!request)grid.current.scrollTop=scroll.current;
  },[selected,view,readRules,request]);
  function open(i:LibraryItem){
    if(!selected){scroll.current=grid.current?.scrollTop||0;setTab("Overview");setBrowse({});}
    if(selected?.kind==="style")setParent(selected);
    setSelected(i);
  }
  function clear(){
    setShortlist(undefined);setQuery("");setKind("");setCollection("");setStyle("");setAspect("");toggleFavorites(false);setCursor(0);setOptions(false);
  }
  async function action(method:string,args?:any) {setWorking(true);setError("");try {onState(await window.nami.call(method,args));setGeneration(v=>v+1);setConnecting(false);setFolderPath("");setLocateId("");}catch(e){setError(message(e));}finally{setWorking(false);}}
  function openFile(rootId:string,path:string){setFileRoot(rootId);setFilePath(path);setView("files");}
  const includedSkills=project?.library?.style?.pack?.members.filter(m=>m.kind==="instruction").length??0;
  const extraSkills=project?.library?.instructions?.length??0;
  const collection=listing.collections.find(c=>c.id===collectionId);
  const filters=!!(query||kind||styleId||aspect||collectionId||favorites);
  const browsing=view==="library"&&!selected&&!request&&!editing&&!readRules;
  const groups=["style","scene","graphic","audio","material","instruction"] as const;
  const sectionOrder: (typeof groups[number])[]=["style","instruction","scene","graphic","audio","material"];
  const category=(i:LibraryItem)=>isAudio(i)?"audio":i.kind;
  const essentials=["first-cut","story-direction","quality-review"];
  const title=(id:typeof groups[number])=>id==="audio"?"Audio":labels[id];
  return <div className={embedded?"library-page":"library-backdrop"}><div className="library-browser" ref={dialog} role={embedded?"region":"dialog"} aria-modal={!embedded||undefined} aria-label="Library">
    <div className="lib-top">
      <div className="lib-nav">
        {(["library","community"] as const).map(v=><button key={v} aria-pressed={view===v} onClick={()=>{setView(v);setRequest(false);setConnecting(false);setEditing(null);setReadRules(false);setSelected(null);setParent(null);}}>{v==="library"?"My Library":"Community"}</button>)}
      </div>
      {browsing&&<>
        <label className="lib-search"><LibraryIcon name="source-material"/><input type="search" ref={search} placeholder="Search library" aria-label="Search library" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        {(kind!=="style"||!!listing.styles.length)&&<button onClick={()=>setRequest(true)}>Create a style</button>}
      </>}
      {view==="folders"&&<button onClick={()=>{setLocateId("");setFolderPath("");setConnecting(v=>!v);}}>＋ Connect folder</button>}
      {view==="library"&&!editing&&!request&&<button aria-label="Connected folders" title="Connected folders" onClick={()=>setView("folders")}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M2 5h8l2 3h10v12H2z"/></svg></button>}
      {!embedded&&<button onClick={onClose} disabled={working} aria-label="Close library">×</button>}
    </div>
    {connecting&&<form className="library-folder-entry" onSubmit={e=>{e.preventDefault();if(folderPath.trim())void action(locateId?"libraryFolders":"library",locateId?{action:"locate",id:locateId,path:folderPath}:{path:folderPath});}}><label>Folder path<input autoFocus value={folderPath} onChange={e=>setFolderPath(e.target.value)} placeholder="Paste a folder location" disabled={working}/></label><button type="submit" disabled={working||!folderPath.trim()}>{locateId?"Locate":"Connect"}</button><button type="button" disabled={working} onClick={()=>void action(locateId?"libraryFolders":"library",locateId?{action:"locate",id:locateId}:undefined)}>Browse…</button><button type="button" disabled={working} onClick={()=>setConnecting(false)}>Cancel</button></form>}
    {error&&<div className="library-error" role="alert"><span>{error}</span><button disabled={working} onClick={()=>setGeneration(v=>v+1)}>Retry</button></div>}
    {request ? <div className="library-body"><AgentRequest project={project} close={()=>setRequest(false)} connectAgent={connectAgent}/></div> : view==="community" ? <CommunityLibrary workspace={workspace} onLibrary={()=>{setView("library");clear();setGeneration(v=>v+1);}}/> : editing ? <div className="library-body"><section ref={detail}><InstructionEditor source={editing.source} onCancel={()=>setEditing(null)} onSaved={()=>{setEditing(null);setSelected(null);setParent(null);setReadRules(false);setView("library");clear();setKind("instruction");setSaved(true);setGeneration(v=>v+1);}}/></section></div> : view==="folders" ? <div className="library-body">
      <div className="library-section-intro"><h3>Connected folders</h3><p>Connect each folder once. Your original files stay where they are.</p></div>
      {!listing.roots.length&&<div className="library-empty">No folders connected yet. Connect a folder to browse its contents.</div>}
      {listing.roots.map(root=><article className="library-root" key={root.id}><div><h4>{root.name}</h4><p className="library-path">{root.path}</p><p>{!root.available?root.issue:root.hidden?"Hidden from My Library":"Connected"}</p></div><div className="library-browser-actions"><button disabled={!root.available} onClick={()=>openFile(root.id,"")}>Files</button><button disabled={working} onClick={()=>{setLocateId(root.id);setFolderPath(root.path);setConnecting(true);}}>Locate</button><button disabled={working} onClick={()=>void action("libraryFolders",{action:"retry",id:root.id})}>Retry</button><button disabled={working} onClick={()=>void action("libraryFolders",{action:root.hidden?"show":"hide",id:root.id})}>{root.hidden?"Show":"Hide"}</button><button disabled={working} onClick={()=>void action("libraryFolders",{action:"disconnect",id:root.id})}>Disconnect</button></div></article>)}
    </div> : view==="files" ? <div className="library-body library-file-view">
      <div className="library-file-toolbar"><h3>{listing.roots.find(r=>r.id===fileRoot)?.name}</h3><div className="library-browser-actions"><button onClick={back}>← {selected?.name||"Library"}</button><button disabled={!filePath} onClick={()=>setFilePath(filePath.split("/").slice(0,-1).join("/"))}>↑ Up</button></div></div>
      <nav aria-label="Folder path" className="library-breadcrumb"><button onClick={()=>setFilePath("")}>Folder</button>{filePath.split("/").filter(Boolean).map((part,i)=><React.Fragment key={i}><span>/</span><button onClick={()=>setFilePath(filePath.split("/").slice(0,i+1).join("/"))}>{part}</button></React.Fragment>)}</nav>
      {loading&&<p role="status">Opening files…</p>}
      {file?.files&&<div className="library-file-list">{file.files.map(f=><button key={f.path} disabled={!!f.issue} title={f.issue||f.name} onClick={()=>setFilePath(f.path)}><span aria-hidden="true">{f.directory?"▸":"·"}</span><span>{f.name}</span><small>{f.issue || (f.directory?"Folder":`${Math.ceil(f.bytes/1024)} KB`)}</small></button>)}{!file.files.length&&<p>This folder is empty.</p>}</div>}
      {file?.text!==undefined&&<pre tabIndex={0} aria-label="File contents">{file.text}</pre>}
      {file?.mediaKind==="image"&&<img className="library-media" src={file.media} alt={file.path}/>}
      {file?.media&&file.mediaKind==="audio"&&<LocalMedia url={file.media}/>}
      {file?.media&&file.mediaKind==="video"&&<LocalMedia url={file.media} video/>}
      {file?.issue&&<p className="library-empty">{file.issue}</p>}
    </div> : <>
      {browsing&&<>
        <div className="lib-tabs lib-filters">
          <button aria-pressed={!kind} onClick={()=>{setShortlist(undefined);setKind("");}}>All</button>
          {groups.map(id=><button key={id} aria-pressed={kind===id} onClick={()=>{setShortlist(undefined);if(id==="style")setStyle("");setKind(id);setSaved(false);}}>{title(id)}</button>)}
          <button className="lib-favorites" aria-pressed={favorites} onClick={()=>toggleFavorites(!favorites)}><LibraryIcon name="favorite" filled={favorites}/>Favorites</button>
          <button aria-pressed={options} onClick={()=>setOptions(!options)}>Filters</button>
          {filters&&<button onClick={clear}>Clear</button>}
        </div>
        {(options||styleId||aspect||collectionId)&&<div className="lib-selects">
          <select aria-label="Collection" value={collectionId} onChange={e=>setCollection(e.target.value)}><option value="">All collections</option>{listing.collections.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select aria-label="Style" value={styleId} onChange={e=>setStyle(e.target.value)}><option value="">All styles</option>{listing.styles.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <select aria-label="Format" value={aspect} onChange={e=>setAspect(e.target.value)}><option value="">All formats</option><option value="landscape">Landscape</option><option value="portrait">Portrait</option><option value="square">Square</option></select>
          {collection&&<button onClick={()=>openFile(collection.rootId,collection.path)}>Collection files</button>}
        </div>}
      </>}
      {project&&<div className="library-project-style"><span>{project.library?.style?<>Style <strong>{project.library.style.name}</strong>{project.library.style.ref.version!=="0.0.0"&&" v"+project.library.style.ref.version}
        {!!project.library.style.lessons?.length&&<> · {project.library.style.lessons.length} saved {project.library.style.lessons.length===1?"preference":"preferences"}</>}</>:project.name}
        {includedSkills>0&&<> · {includedSkills} included {includedSkills===1?"skill":"skills"}</>}
        {extraSkills>0&&<> · {extraSkills} {includedSkills?"extra":"selected"} {extraSkills===1?"skill":"skills"}</>}</span><button onClick={()=>{setReadRules(v=>!v);setSelected(null);setParent(null);}}>{readRules?"Back to library":"Project context"}</button>{project.library?.style&&<button disabled={working} onClick={()=>{setStyle("");void action("selectGuidance",{projectId:project.id,revision:project.revision,style:null});}}>Clear style</button>}</div>}
      <div className="library-body" ref={grid}>
        {readRules&&project?<ProjectInstructions project={project} onState={onState}/>:selected?<section ref={detail} tabIndex={-1} className="library-item-page">
          <div className="library-detail-heading"><div className="library-section-intro"><h3>{selected.name}</h3></div><div className="library-browser-actions"><button onClick={back}>← {parent?.name||"Library"}</button></div></div>
          {selected.kind==="graphic"&&selected.native?<GraphicDetail key={selected.id} item={selected} project={project} start={start} trackId={trackId} onAdded={onAdded} onFile={path=>openFile(selected.rootId,path)}/>:selected.kind==="style"?<StyleDetail key={selected.id} item={selected} project={project} onState={onState} tab={tab} setTab={setTab} browse={browse} setBrowse={setBrowse} open={open} onFile={path=>openFile(selected.rootId,path)}/>:selected.kind==="instruction"?<InstructionDetail key={selected.id} item={selected} project={project} onState={onState} onEdit={source=>setEditing({source})} onFile={path=>openFile(selected.rootId,path)}/>:<div className="library-item-detail">{isAudio(selected)&&<Waveform item={selected}/>}<p>{selected.compatibility}</p><div className="library-item-meta">{selected.version&&<span>Version {selected.version}</span>}</div><div className="library-browser-actions"><button onClick={()=>openFile(selected.rootId,selected.contentPath||selected.path)}>Open file</button><button onClick={()=>openFile(selected.rootId,selected.path.split("/").slice(0,-1).join("/"))}>Browse related files</button></div></div>}
        </section>:<>
        {!!listing.roots.filter(r=>!r.available).length&&<div className="library-error"><span>Some connected folders are unavailable.</span><button onClick={()=>setView("folders")}>Manage folders</button></div>}
        {collection?.issues.map((issue,i)=><p role="alert" key={i}>{issue}</p>)}
        {saved&&<p role="status">Skill saved to your library.</p>}
        {loading&&<p role="status">Loading…</p>}
        {!loading&&!error&&!listing.total&&kind==="style"&&!listing.styles.length&&!favorites&&!query&&!collectionId&&!aspect&&!shortlist
          ? <AgentRequest project={project} connectAgent={connectAgent}/>
          : !loading&&!error&&!listing.total&&<div className="library-empty">{favorites?"No favorites match this view.":filters?"No items match these filters.":"Connect a folder to get started."}
          {filters&&<button onClick={clear}>Show all items</button>}
          {kind==="instruction"&&<button onClick={()=>setEditing({source:null})}>New skill</button>}
          <button onClick={()=>setView("folders")}>Connected folders</button>
        </div>}
        {!loading&&sectionOrder.map(id=>{
          const items=listing.items.filter(i=>category(i)===id);
          if(!items.length)return null;
          if(shortlist)items.sort((a,b)=>shortlist.indexOf(a.id)-shortlist.indexOf(b.id));
          const featured=id==="instruction"&&!filters&&items.length>3&&listing.items.some(i=>i.kind!=="instruction");
          if(id==="instruction"){
            const rank=(i:LibraryItem)=>i.rootId==="builtin"&&essentials.includes(i.itemId)?essentials.indexOf(i.itemId):3;
            items.sort((a,b)=>rank(a)-rank(b));
          }
          return <section key={id} className={"lib-section lib-"+id}>
            <div className="lib-heading"><h3>{shortlist?"Suggested styles":title(id)}</h3>
              {shortlist&&<button onClick={()=>{clear();setKind("style");}}>All styles →</button>}
              {featured?<button onClick={()=>setKind(id)}>All skills →</button>:id==="instruction"&&<button onClick={()=>{setSaved(false);setEditing({source:null});}}>＋ New skill</button>}
            </div>
            <div className="lib-grid">{(featured?items.slice(0,3):items).map(i=><ItemCard key={i.id} item={i} open={()=>open(i)} book={book}
              collection={(id==="style"?listing.styles:items).some(other=>other.id!==i.id&&other.name===i.name)?listing.collections.find(c=>c.id===i.collectionId)?.name:undefined}/>)}</div>
          </section>;
        })}
        {(cursor>0||listing.nextCursor!==undefined)&&<div className="library-pagination"><button disabled={cursor===0||loading} onClick={()=>setCursor(Math.max(0,cursor-50))}>Previous</button><span>{cursor+1}–{Math.min(cursor+50,listing.total)} of {listing.total}</span><button disabled={listing.nextCursor===undefined||loading} onClick={()=>setCursor(listing.nextCursor!)}>Next</button></div>}
        </>}
      </div>
    </>}
  </div></div>;
}
