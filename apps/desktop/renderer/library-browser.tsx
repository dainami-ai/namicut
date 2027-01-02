import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../../packages/project-core";
import type { LibraryFileResult, LibraryItem, LibraryListing } from "../../../packages/motion/catalogue";
import { assetType, categories } from "../../../packages/motion/library-browse";
import type { LibraryPage } from "../../../packages/motion/library-page";
import type { ShelfRow } from "../../../packages/motion/shelf";
import { onApp } from "./app-events";
import { useDialogFocus } from "./dialog-focus";
import { ArchiveImport } from "./library-archive";
import { GetMark, ItemCard, MoreButton, ShelfCard, useFavorites, type MenuRow } from "./library-cards";
import { DoneMark, LibraryIcon, Line } from "./library-icons";
import { ItemPage, NewSkill, PinnedStylePage, type SavedStyle } from "./library-item";
import { useShelf } from "./library-shelf";
import { ChooseFilm, ChooseVideo, CreateStyle } from "./library-use";
import { Cover, LocalMedia, errorText, shelfUrl } from "./library-visuals";
import { toast } from "./toast";
import type { ProjectRow } from "./workspace-home";
import "./library-browser.css";

const rooms={style:"Styles",assets:"Assets",instruction:"Skills"} as const;
type Room=keyof typeof rooms;
const kinds=[["graphic","Graphics"],["transition","Transitions"],["scene","Scenes"],["audio","Sound effects"],["music","Music"],["material","Media"]] as const;
const essentials=["first-cut","story-direction","quality-review"];
const empty:LibraryListing={roots:[],collections:[],items:[],total:0,styles:[]};
const roomOf=(kind:string):Room=>kind==="style"||kind==="instruction"?kind:"assets";
const canPlace=(i:LibraryItem)=>i.kind==="material"&&/\.(mp3|wav|m4a|png|webp|jpe?g|mp4)$/i.test(i.path);
/** What is open: an item on this computer, one on the community shelf, or the copy a video keeps. */
type Open={id?:string;row?:string;pinned?:string};
export type LibraryOpen={key?:string;ids?:string[];pinned?:boolean;side?:"community"|"mine"};

export function LibraryBrowser({projects=[],embedded=false,suspended,start:opening,connectAgent,workspace,onClose,onState,onUsed,project,time,trackId}:{
  projects?:ProjectRow[];embedded?:boolean;suspended?:boolean;start?:LibraryOpen;connectAgent?:()=>void;workspace:string;onClose:()=>void;onState:(state:any)=>void;
  /** It is on a video now. */onUsed:(state:any,kind:string,name:string,before?:Project)=>void;project:Project|null;time:number;trackId:string;
}) {
  const dialog=useRef<HTMLDivElement>(null),grid=useRef<HTMLDivElement>(null),search=useRef<HTMLInputElement>(null),scroll=useRef(0);
  useDialogFocus(dialog,!embedded);
  const book=useFavorites("namicut.library.favorites."+workspace),sideKey="namicut.library.side."+workspace;
  const wanted=opening?.ids?.length===1?opening.ids[0]:undefined,online=wanted?.startsWith("community:")?wanted.slice(10):undefined;
  const [generation,setGeneration]=useState(0),shelf=useShelf(workspace,generation);
  const [room,setRoom]=useState<Room>("style"),[side,setSide]=useState<"community"|"mine"|null>(()=>opening?.side??(online?"community":opening?.ids?.length||opening?.pinned?"mine":localStorage.getItem(sideKey) as any));
  const [query,setQuery]=useState(""),[category,setCategory]=useState(""),[asset,setAsset]=useState(""),[favorites,setFavorites]=useState(false),[cursor,setCursor]=useState(0);
  const [shortlist,setShortlist]=useState(opening?.ids&&opening.ids.length>1?opening.ids:undefined);
  const [open,setOpen]=useState<Open|null>(opening?.pinned&&project?{pinned:project.id}:online?{row:online}:wanted?{id:wanted}:null);
  const [copyPage,setCopyPage]=useState<SavedStyle>();
  const [retry,setRetry]=useState(0),retried=useRef(0);
  const [page,setPage]=useState<LibraryPage|null>(null),[editing,setEditing]=useState(false),[writing,setWriting]=useState(false);
  const [view,setView]=useState<"library"|"folders"|"files"|"archive"|"skill">("library"),[creating,setCreating]=useState(false),[filming,setFilming]=useState(false),[choosing,setChoosing]=useState<{item:LibraryItem;digest?:string}|null>(null);
  const [listing,setListing]=useState<LibraryListing>(empty),[loading,setLoading]=useState(true),[error,setError]=useState(""),[working,setWorking]=useState(false);
  const community=side==="community",browsing=view==="library"&&!open;

  // Any save, from here or from an agent, shows at once.
  useEffect(()=>onApp(e=>{if(e.type==="libraryChanged"||e.type==="libraryReady")setGeneration(v=>v+1);}),[]);
  // An empty library opens on the community.
  useEffect(()=>{
    if(side||loading)return;
    const first=listing.collections.some(c=>c.rootId!=="builtin")?"mine":"community";
    setSide(first);localStorage.setItem(sideKey,first);
  },[side,loading,listing]);
  const visibleStyle=!suspended&&view==="library"&&page?.item.kind==="style"&&open?page.item.id:undefined,busy=editing||writing||working||view==="skill"||!!choosing;
  useEffect(()=>{
    if(suspended)return;
    const report=(on:boolean)=>void window.nami.call("libraryView",{workspace,open:on,styleId:visibleStyle,editing:busy}).catch(()=>{});
    report(true);
    return ()=>report(false);
  },[workspace,suspended,visibleStyle,busy]);
  const positionKey=side && !query && !category && !asset && !favorites && !shortlist && !cursor
    ? sideKey+".scroll."+side+"."+room : undefined;
  useLayoutEffect(()=>{setCursor(0);},[query,room,category,asset,side,favorites]);
  useLayoutEffect(()=>{
    scroll.current=positionKey ? Number(sessionStorage.getItem(positionKey))||0 : 0;
    if (browsing && grid.current) grid.current.scrollTop=scroll.current;
  },[positionKey,query,category,asset,favorites,cursor]);
  useEffect(()=>{
    if (!browsing || suspended) return;
    // Refresh externally changed packs after the metadata cache expires.
    const timer=window.setInterval(()=>{if(!document.hidden)setGeneration(v=>v+1);},31_000);
    return ()=>clearInterval(timer);
  },[browsing,suspended]);
  useEffect(()=>{
    let live=true;setLoading(true);setError("");
    const saved=favorites?book.saved:undefined,itemIds=shortlist?(saved?shortlist.filter(id=>saved.includes(id)):shortlist):saved;
    const timer=setTimeout(()=>{
      window.nami.call("libraryList",{query,kind:room==="assets"?undefined:room,cursor,section:room==="assets"?"assets":room==="style"?"styles":"skills",category,assetType:asset,includeParts:favorites,...(itemIds?{itemIds}:{})})
        .then(v=>{if(live)setListing(v);}).catch(e=>{if(live)setError(errorText(e));}).finally(()=>{if(live)setLoading(false);});
    },query?120:0);
    return ()=>{live=false;clearTimeout(timer);};
  },[query,room,category,asset,cursor,generation,favorites,favorites?book.saved:null,shortlist]);
  useLayoutEffect(()=>{
    if (browsing && grid.current && (community ? shelf.items : !loading)) grid.current.scrollTop=scroll.current;
  },[browsing,community,loading,shelf.items]);

  /* ---- the open item ---- */
  const row=open&&(open.row?shelf.items?.find(i=>i.id===open.row):shelf.items?.find(i=>i.itemId===open.id));
  const localId=open?.id??(row?.installed?row.itemId:undefined);
  const pinned = open?.pinned, digest = pinned ? project?.library?.style?.ref.digest : undefined;
  useEffect(()=>{
    if (pinned) {
      if (project?.id!==pinned || !digest) { setOpen(null); setPage(null); return; }
      let live=true;
      setCopyPage(undefined);setError("");
      const refresh=retry!==retried.current;
      retried.current=retry;
      window.nami.call("libraryPage",{projectId:pinned,selected:true,retry:refresh}).then(v=>{
        if (!live) return;
        setPage(v.page??null);
        setCopyPage(v.copy);
      }).catch(e=>{if(live){setPage(null);setError(errorText(e));}});
      return ()=>{live=false;};
    }
    if(!localId)return setPage(null);
    let live=true;
    window.nami.call("libraryPage",{id:localId}).then(v=>{if(live){setPage(v);setError("");if(!open?.row)setRoom(roomOf(v.item.kind));}}).catch(e=>{
      if(!live)return;
      setPage(null);
      // An agent took it away while its page was open.
      if(/no longer in your Library/.test(errorText(e))&&!open?.row)setOpen(null);else setError(errorText(e));
    });
    return ()=>{live=false;};
  },[localId,generation,pinned,digest,retry,project?.id]);
  const here=page&&(pinned ? page.digest===digest && project?.id===pinned : page.item.id===localId)?page:undefined;
  // The community page shows what is online now. The page in My Library shows the version on this computer.
  const shownRow=row&&(open?.row||row.installed===here?.item.version)?row:undefined;
  const films=useMemo(()=>new Map((shelf.items??[]).flatMap(i=>i.scenes??[]).filter(s=>s.film).map(s=>[s.cover,s.film!])),[shelf.items]);

  function show(next:Open){if(browsing)scroll.current=grid.current?.scrollTop||0;setError("");setPage(null);setEditing(false);setWriting(false);setOpen(next);setView("library");}
  function back(){
    if(view==="archive")setView("folders");
    else if(view!=="library")setView("library");
    else if(open){
      const id=open.row??open.id;setOpen(null);setEditing(false);setWriting(false);setError("");
      if(id)requestAnimationFrame(()=>grid.current?.querySelector<HTMLButtonElement>(`[data-item="${CSS.escape(id)}"]`)?.focus({preventScroll:true}));
    }else onClose();
  }
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(suspended||embedded&&e.target instanceof Node&&e.target!==document.body&&!dialog.current?.contains(e.target))return;
      if(e.key==="Escape"&&!e.defaultPrevented&&!busy&&!creating){e.stopPropagation();back();}
      if((e.metaKey||e.ctrlKey)&&e.key==="f"&&search.current){e.preventDefault();search.current.focus();}
    };
    document.addEventListener("keydown",key);
    return ()=>document.removeEventListener("keydown",key);
  });
  useLayoutEffect(()=>{if(grid.current)grid.current.scrollTop=browsing?scroll.current:0;},[browsing,open?.id,open?.row,view]);

  function clear(){setShortlist(undefined);setQuery("");setCategory("");setAsset("");setFavorites(false);setCursor(0);}
  function goSide(next:"community"|"mine"){if(next!==side){clear();setSide(next);localStorage.setItem(sideKey,next);setError("");}}
  function goRoom(next:Room){clear();setRoom(next);setView("library");setOpen(null);setEditing(false);setWriting(false);setError("");}

  /* ---- what a person can do ---- */
  async function attempt(run:()=>Promise<void>){setWorking(true);setError("");try{await run();}catch(e){setError(errorText(e));}finally{setWorking(false);}}
  const find=async(id:string)=>{
    const item=((await window.nami.call("libraryList",{itemIds:[id],includeParts:true})) as LibraryListing).items[0];
    if(!item)throw new Error("This item is no longer in your library.");
    return item;
  };
  async function getRow(i:ShelfRow){if(await shelf.get(i))setGeneration(v=>v+1);}
  /** The library id of a community item, downloading what is shown first, and the digest of what was shown. */
  const bring=async(i:ShelfRow)=>i.installed&&!i.update?{id:i.itemId,digest:here?.item.id===i.itemId?here.digest:undefined}:shelf.get(i).then(got=>{if(got)setGeneration(v=>v+1);return got;});
  // What an open form started from. An agent's save in between must not be written over.
  const began=useRef<{id:string;digest?:string}|null>(null);
  useEffect(()=>{if(!editing&&!writing)began.current=null;else if(here&&began.current?.id!==here.item.id)began.current={id:here.item.id,digest:here.digest};},[editing,writing,here]);
  const asking=useRef(open);asking.current=open;
  async function useRow(i:ShelfRow){
    const from=open,got=await bring(i);
    // The person moved on while it was coming. It is in their library now.
    if(got&&asking.current===from)await use(await find(got.id),got.digest);
  }
  /** `shown`: the digest of the open page, or of the card at the click. Something else is never used in its place. */
  async function use(item:LibraryItem,shown?:string){await attempt(async()=>{
    const digest=shown??(await window.nami.call("libraryPage",{id:item.id})).digest;
    if(project)await put(item,project,digest);else setChoosing({item,digest});
  });}
  async function put(item:LibraryItem,before:Project,digest?:string){
    const args={projectId:before.id,revision:before.revision};let state;
    if(item.kind==="style"){
      state=await window.nami.call("selectGuidance",{...args,style:item.id,styleDigest:digest});
    }else if(item.kind==="instruction"){
      state=await window.nami.call("selectGuidance",{...args,instructions:[...otherSkills(before,item),{id:item.id,digest}]});
    }else if(item.kind==="graphic"){
      const {motion,digest:now}=await window.nami.call("libraryGraphicPreview",{id:item.id});
      if(digest&&now!==digest)throw new Error("This just changed. Look at it again, then retry.");
      state=await window.nami.call("libraryGraphicAdd",{...args,previewId:motion.id,start:project?time:0,trackId:project?trackId:"motion",fitToCanvas:true});
    }else state=await window.nami.call("libraryAddMedia",{...args,id:item.id,digest,start:project?time:0});
    onState(state);onUsed(state,item.kind,item.name,before);
  }
  async function putIn(projectId:string|null){
    const {item,digest}=choosing!,opened=await window.nami.call(projectId?"open":"create",projectId?{id:projectId}:{});
    if(!opened?.project||opened.workspace!==workspace)throw new Error("Reopen the Library, then try again.");
    onState(opened);await put(item,opened.project,digest);
  }
  async function copy(from:{id?:string;digest?:string;row?:ShelfRow;name:string}){
    await attempt(async()=>{
      const got=from.id?{id:from.id,digest:from.digest}:from.row&&await bring(from.row);
      if(!got)return;
      const made=await window.nami.call("libraryManage",{action:"copy",...got,name:(from.name+" copy").slice(0,60)});
      setSide("mine");localStorage.setItem(sideKey,"mine");show({id:made.id});setEditing(true);
    });
  }
  async function remove(item:LibraryItem){
    await attempt(async()=>{
      const {receipt}=await window.nami.call("libraryManage",{action:"remove",id:item.id});
      setOpen(null);setEditing(false);
      toast(`${item.name} ${item.home==="own"?"deleted":"removed"}`,()=>void window.nami.call("libraryManage",{action:"restore",receipt}).catch(e=>toast(errorText(e))));
    });
  }
  async function save(changes:object){
    const {item,digest}=page!;let saved;
    try{saved=await window.nami.call("libraryEdit",{action:"save",id:item.id,digest:began.current?.digest??digest,changes});}
    catch(e){throw /changed since you read it/.test(errorText(e))?new Error("This changed while you were editing. Copy your words, cancel, then edit again."):e;}
    const form=began.current;if(form)form.digest=saved.digest;
    setPage(await window.nami.call("libraryPage",{id:item.id}));
    toast("Saved",()=>void window.nami.call("libraryManage",{action:"undo",id:saved.id,digest:saved.digest}).then(back=>{if(form?.digest===saved.digest)form!.digest=back.digest;}).catch(e=>toast(errorText(e))));
  }
  const favorite=(id:string):MenuRow=>["star",book.saved.includes(id)?"Remove from favorites":"Add to favorites",()=>{toast(book.saved.includes(id)?"Removed from favorites":"Added to favorites");book.toggle(id);}];
  const copyable=(i:LibraryItem)=>i.kind==="instruction"||(i.kind==="style"||i.kind==="graphic"&&i.native)&&!!i.version&&i.path.endsWith(".json");
  const menuOf=(i:LibraryItem):MenuRow[]=>[
    ...(i.editable?[["pencil","Edit",()=>{show({id:i.id});setEditing(true);}] as MenuRow]:[]),favorite(i.id),
    ...(copyable(i)?[["copy","Make a copy",()=>void copy({id:i.id,name:i.name})] as MenuRow]:[]),
    ...(i.home&&!(i.styles.length&&i.kind!=="style")?[["bin",i.home==="own"?"Delete":"Remove",()=>void remove(i)] as MenuRow]:[]),
  ];

  /* ---- lists ---- */
  const words=query.trim().toLowerCase(),byId=useMemo(()=>new Map((shelf.items??[]).map(i=>[i.itemId,i])),[shelf.items]);
  const rows=(shelf.items??[]).filter(i=>roomOf(i.kind)===room&&(!asset||i.kind===asset)&&(!category||i.category===category)&&(!words||[i.name,i.description,i.category,...i.tags].some(v=>v?.toLowerCase().includes(words))));
  const failure=(id?:string)=>shelf.failed&&shelf.failed.id===id?shelf.failed.text:undefined;
  const shelfCard=(i:ShelfRow)=><ShelfCard key={i.id} item={i} working={working||!!shelf.getting[i.id]} open={()=>show({row:i.id})} failed={failure(i.id)}
    onAdd={i.kind==="audio"||i.kind==="music"?()=>void useRow(i):undefined} end={<GetMark item={i} shelf={shelf} onGet={v=>void getRow(v)}/>}/>;
  const ownCard=(i:LibraryItem)=>{
    const online=byId.get(i.id),twin=listing.items.some(o=>o.id!==i.id&&o.kind===i.kind&&o.name===i.name)?listing.collections.find(c=>c.id===i.collectionId)?.name:undefined;
    return <ItemCard key={i.id} item={i} row={online?.installed===i.version?online:undefined} collection={twin!==i.name?twin:undefined} working={working} open={()=>show({id:i.id})} failed={failure(online?.id)}
      onAdd={canPlace(i)?()=>void use(i):undefined}
      end={community?<DoneMark/>:<>{online&&(online.update||shelf.getting[online.id])?<GetMark item={online} shelf={shelf} onGet={v=>void getRow(v)}/>:i.home==="downloaded"||i.rootId==="builtin"?<DoneMark/>:null}<MoreButton name={i.name} rows={menuOf(i)}/></>}/>;
  };
  const rank=(i:LibraryItem)=>i.rootId==="builtin"&&essentials.includes(i.itemId)?essentials.indexOf(i.itemId):3;
  const mine=(shortlist?[...listing.items].sort((a,b)=>shortlist.indexOf(a.id)-shortlist.indexOf(b.id)):room==="instruction"?[...listing.items].sort((a,b)=>rank(a)-rank(b)):listing.items);
  const section=(id:string,title:string|undefined,cards:React.ReactNode[])=>!!cards.length&&<section key={id} className={"lib-section lib-"+id}>{title&&<div className="lib-heading"><h3>{title}</h3>{shortlist&&<button onClick={clear}>All styles →</button>}</div>}<div className="lib-grid">{cards}</div></section>;
  const lists=community?(room==="assets"?kinds.map(([id,title])=>section(id,title,rows.filter(i=>i.kind===id).map(shelfCard))):[section(room,undefined,[...rows.map(shelfCard),...(room==="instruction"?mine.filter(i=>i.rootId==="builtin").map(ownCard):[])])])
    :room==="assets"?kinds.map(([id,title])=>section(id,title,mine.filter(i=>assetType(i)===id).map(ownCard))):[section(room,shortlist?"Suggested styles":undefined,mine.map(ownCard))];
  const nothing=!lists.some(Boolean),filtered=!!(words||category||asset||favorites||shortlist);
  const assetTabs=kinds.filter(([id])=>shelf.items?.some(i=>i.kind===id)||!community&&(asset===id||listing.items.some(i=>assetType(i)===id))||!["scene","material"].includes(id));

  /* ---- the item page's buttons ---- */
  function itemPage(){
    if(pinned && !here) {
      const again=()=>setRetry(n=>n+1);
      if(copyPage && copyPage.digest===digest) return <PinnedStylePage key={digest} page={copyPage} retry={again}/>;
      const style=project?.library?.style;
      return <div role="status">{style?.name} · {style?.ref.version} {error?<>{error} <button onClick={again}>Retry</button></>:"Loading…"}</div>;
    }
    const item=here?.item,style=project?.library?.style,skill=item?.kind==="instruction"&&project?.library?.instructions?.find(p=>samePin(p,item));
    const kind=shownRow?.kind??item?.kind,job=row?shelf.getting[row.id]:undefined,go=()=>void(shownRow&&open!.row?useRow(shownRow):use(item!,here?.digest));
    const isStyle=kind==="style",same=isStyle&&item&&style&&samePin(style,item),current=same&&style!.ref.digest===here!.digest&&!(open!.row&&row?.update);
    const label=current?"On this video":same?"Update on this video":isStyle?"Use this style":kind==="instruction"?`Use in ${project?"this":"a"} video`:"Add to video";
    const usable=isStyle||kind==="instruction"||kind==="graphic"&&(!item||item.native)||kind==="transition"||item&&canPlace(item);
    const menu=item?menuOf(item).filter(m=>m[1]!=="Edit"):[["copy","Make a copy",()=>void copy({row:row!,name:row!.name})] as MenuRow];
    return <ItemPage key={open!.row??open!.id} row={shownRow} page={here} films={films} error={error} menu={menu} job={job} failed={failure(row?.id)} onStop={()=>row&&shelf.cancel(row.id)}
      use={skill?{label:"Remove from this video",primary:false,disabled:working,run:()=>void attempt(async()=>{
        onState(await window.nami.call("selectGuidance",{projectId:project!.id,revision:project!.revision,instructions:otherSkills(project!,item!)}));toast("Removed from this video");
      })}:usable?{label,disabled:working||!!current||!item&&(!shownRow||!!shownRow.installed&&!shownRow.update),run:go}:undefined}
      onUpdate={row?.update?()=>void getRow(row):undefined}
      onCopy={(item?here!.copyable:!!row)?()=>void copy(item?{id:item.id,digest:here!.digest,name:item.name}:{row:row!,name:row!.name}):undefined}
      editing={editing} setEditing={value=>{if(value&&pinned&&item)setOpen({id:item.id});setEditing(value);}} onBusy={setWriting} save={item?.editable&&here?save:undefined} onFilm={isStyle&&item?.editable&&here?()=>setFilming(true):undefined}
      onFile={item&&!item.home&&item.rootId!=="builtin"?()=>setView("files"):undefined}/>;
  }

  return <div className={embedded?"library-page":"library-backdrop"}><div className="library-browser" ref={dialog} role={embedded?"region":"dialog"} aria-modal={!embedded||undefined} aria-label="Library">
    <div className="lib-top">
      <div className="lib-nav">{(Object.keys(rooms) as Room[]).map(v=><button key={v} disabled={working} aria-pressed={room===v} onClick={()=>goRoom(v)}>{rooms[v]}</button>)}</div>
      {browsing&&<>
        <div className="lib-sides">{([["community","Community"],["mine","My Library"]] as const).map(([v,name])=><button key={v} aria-pressed={side===v} onClick={()=>goSide(v)}>{name}</button>)}</div>
        <label className="lib-search"><LibraryIcon name="source-material"/><input type="search" ref={search} placeholder={"Search "+rooms[room].toLowerCase()} aria-label="Search library" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        {!community&&room==="style"&&<button onClick={()=>setCreating(true)}>＋ Create a style</button>}
        {!community&&room==="instruction"&&<button onClick={()=>setView("skill")}>＋ New skill</button>}
        {!community&&<button className="lib-folders" aria-label="Connected folders" title="Connected folders" onClick={()=>setView("folders")}><Line name="folder" size={17}/></button>}
      </>}
      {!embedded&&<button className="lib-close" onClick={onClose} disabled={working} aria-label="Close library">×</button>}
    </div>
    {error&&!open&&<div className="library-error" role="alert"><span>{error}</span><button disabled={working} onClick={()=>setGeneration(v=>v+1)}>Retry</button></div>}
    {browsing&&room!=="instruction"&&<div className="lib-tabs lib-filters">
      {room==="style"?["",...categories].map(c=><button key={c} aria-pressed={category===c} onClick={()=>{setShortlist(undefined);setCategory(c);}}>{c||"All styles"}</button>)
        :[["","All assets"],...assetTabs].map(([id,name])=><button key={id} aria-pressed={asset===id} onClick={()=>setAsset(id)}>{name}</button>)}
      {!community&&<button className="lib-favorites" aria-pressed={favorites} onClick={()=>setFavorites(!favorites)}><LibraryIcon name="favorite" filled={favorites}/>Favorites</button>}
    </div>}
    {view==="archive"?<ArchiveImport back={<BackButton to="Connected folders" back={back}/>} onLibrary={()=>{setView("library");goSide("mine");setGeneration(v=>v+1);}}/>:<div className="library-body" ref={grid} onScroll={e=>{
      if (!browsing || (community ? !shelf.items : loading)) return;
      scroll.current=e.currentTarget.scrollTop;
      if (positionKey) sessionStorage.setItem(positionKey,String(scroll.current));
    }}>
      {view==="folders"?<Folders listing={listing} back={back} archive={()=>setView("archive")} changed={state=>{onState(state);setGeneration(v=>v+1);}}/>
        :view==="files"?<Files rootId={here!.item.rootId} name={here!.item.name} start={here!.item.contentPath||here!.item.path} back={back}/>
        :view==="skill"?<><BackButton to="Skills" back={back}/><NewSkill close={back} onBusy={setWriting} onSaved={id=>show({id})}/></>
        :open?<section className="library-item-page"><BackButton to={rooms[room]} back={back} disabled={working}/>{itemPage()}</section>
        :!side?<p role="status">Loading…</p>:<>
          {community&&(shelf.offline||shelf.error)&&<div className="library-error"><span>{shelf.items?"You are offline. Some items may not open.":shelf.error}</span><button onClick={shelf.retry}>Try again</button></div>}
          {!community&&listing.roots.some(r=>!r.available)&&<div className="library-error"><span>Some connected folders are unavailable.</span><button onClick={()=>setView("folders")}>See folders</button></div>}
          {lists}
          {nothing&&((community?!shelf.items&&!shelf.error:loading)?<p role="status">Loading…</p>:(community?!shelf.items:!!error)?null:<div className="library-empty">{filtered?"No matches.":"Nothing here yet."}{!community&&<button onClick={()=>goSide("community")}>Browse the community</button>}</div>)}
          {!community&&(cursor>0||listing.nextCursor!==undefined)&&<div className="library-pagination"><button disabled={cursor===0||loading} onClick={()=>setCursor(Math.max(0,cursor-50))}>Previous</button><span>{cursor+1}–{Math.min(cursor+50,listing.total)} of {listing.total}</span><button disabled={listing.nextCursor===undefined||loading} onClick={()=>setCursor(listing.nextCursor!)}>Next</button></div>}
        </>}
    </div>}
    {creating&&<CreateStyle project={project} connectAgent={connectAgent} close={()=>setCreating(false)}/>}
    {filming&&here&&<ChooseFilm name={here.item.name} tall={here.item.aspect==="portrait"} cover={<Cover item={here.item}/>} projects={projects} close={()=>setFilming(false)}
      apply={async sample=>{await save({sample});setFilming(false);}}/>}
    {choosing&&<ChooseVideo item={choosing.item} line={choosing.item.description} projects={projects} apply={putIn} close={()=>setChoosing(null)} cover={<ChoiceCover item={choosing.item} row={byId.get(choosing.item.id)}/>}/>}
  </div></div>;
}
const samePin=(pin:{ref:{collectionId:string;itemId:string}},item:LibraryItem)=>pin.ref.itemId===item.itemId&&pin.ref.collectionId===item.collectionId.slice(item.rootId.length+1);
const otherSkills=(p:Project,item:LibraryItem)=>(p.library?.instructions??[]).filter(v=>!samePin(v,item)).map(v=>({pinDigest:v.ref.digest}));
const BackButton=({to,back,disabled}:{to:string;back:()=>void;disabled?:boolean})=><div className="lib-back"><button disabled={disabled} onClick={back}>← {to}</button></div>;
function ChoiceCover({item,row}:{item:LibraryItem;row?:ShelfRow}) {
  if(item.kind==="instruction")return <span className="lib-blank"><LibraryIcon name={item.itemId}/></span>;
  if(item.kind==="material"&&!/\.(png|jpe?g|webp)$/i.test(item.path))return <span className="lib-blank"><LibraryIcon name="motion-sound"/></span>;
  return row?.film&&row.installed===item.version?<video src={shelfUrl(row.film)} style={{background:row.tile}} autoPlay muted loop playsInline/>:<Cover item={item}/>;
}

/** Folders on this computer, or on a shared drive. The files stay where they are. */
function Folders({listing,back,archive,changed}:{listing:LibraryListing;back:()=>void;archive:()=>void;changed:(state:any)=>void}) {
  const [entry,setEntry]=useState<{id?:string;path:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[files,setFiles]=useState<{id:string;name:string}|null>(null);
  async function run(method:string,args?:any){setBusy(true);setError("");try{changed(await window.nami.call(method,args));setEntry(null);}catch(e){setError(errorText(e));}finally{setBusy(false);}}
  const connect=(path?:string)=>run(entry!.id?"libraryFolders":"library",entry!.id?{action:"locate",id:entry!.id,...(path?{path}:{})}:path?{path}:undefined);
  if(files)return <Files rootId={files.id} name={files.name} start="" back={()=>setFiles(null)}/>;
  return <>
    <BackButton to="Library" back={back}/>
    <div className="lib-heading"><h3>Connected folders</h3><div className="lib-row"><button onClick={archive}>＋ Add archive</button><button onClick={()=>setEntry(entry?null:{path:""})}>＋ Connect folder</button></div></div>
    {error&&<div className="library-error" role="alert"><span>{error}</span></div>}
    {entry&&<form className="library-folder-entry" onSubmit={e=>{e.preventDefault();if(entry.path.trim())void connect(entry.path);}}><label>Folder path<input autoFocus value={entry.path} onChange={e=>setEntry({...entry,path:e.target.value})} placeholder="Paste a folder location" disabled={busy}/></label><button type="submit" disabled={busy||!entry.path.trim()}>{entry.id?"Locate":"Connect"}</button><button type="button" disabled={busy} onClick={()=>void connect()}>Browse…</button><button type="button" disabled={busy} onClick={()=>setEntry(null)}>Cancel</button></form>}
    {!listing.roots.length&&<div className="library-empty">No folders connected yet.</div>}
    {listing.roots.map(root=><article className="library-root" key={root.id}><div><h4>{root.name}</h4><p className="library-path">{root.path}</p>{(!root.available||root.hidden)&&<p>{!root.available?root.issue:"Hidden from My Library"}</p>}</div><div className="library-browser-actions">
      <button disabled={!root.available} onClick={()=>setFiles({id:root.id,name:root.name})}>Files</button><button disabled={busy} onClick={()=>setEntry({id:root.id,path:root.path})}>Locate</button>
      <button disabled={busy} onClick={()=>void run("libraryFolders",{action:"retry",id:root.id})}>Retry</button><button disabled={busy} onClick={()=>void run("libraryFolders",{action:root.hidden?"show":"hide",id:root.id})}>{root.hidden?"Show":"Hide"}</button><button disabled={busy} onClick={()=>void run("libraryFolders",{action:"disconnect",id:root.id})}>Disconnect</button></div></article>)}
  </>;
}
function Files({rootId,name,start,back}:{rootId:string;name:string;start:string;back:()=>void}) {
  const [at,setAt]=useState(start),[file,setFile]=useState<LibraryFileResult|null>(null),[error,setError]=useState(""),parts=at.split("/").filter(Boolean);
  useEffect(()=>{let live=true;setFile(null);setError("");window.nami.call("libraryGet",{rootId,path:at}).then(v=>{if(live)setFile(v);}).catch(e=>{if(live)setError(errorText(e));});return ()=>{live=false;};},[rootId,at]);
  return <div className="library-file-view">
    <BackButton to={name} back={back}/>
    <nav aria-label="Folder path" className="library-breadcrumb"><button onClick={()=>setAt("")}>Folder</button>{parts.map((part,i)=><React.Fragment key={i}><span>/</span><button onClick={()=>setAt(parts.slice(0,i+1).join("/"))}>{part}</button></React.Fragment>)}</nav>
    {error?<p role="alert">{error}</p>:!file&&<p role="status">Opening files…</p>}
    {file?.files&&<div className="library-file-list">{file.files.map(f=><button key={f.path} disabled={!!f.issue} title={f.issue||f.name} onClick={()=>setAt(f.path)}><span aria-hidden="true">{f.directory?"▸":"·"}</span><span>{f.name}</span>{f.issue&&<small>{f.issue}</small>}</button>)}{!file.files.length&&<p>This folder is empty.</p>}</div>}
    {file?.text!==undefined&&<pre tabIndex={0} aria-label="File contents">{file.text}</pre>}
    {file?.mediaKind==="image"&&<img className="library-media" src={file.media} alt={file.path}/>}
    {file?.media&&file.mediaKind!=="image"&&<LocalMedia url={file.media} video={file.mediaKind==="video"}/>}
    {file?.issue&&<p className="library-empty">{file.issue}</p>}
  </div>;
}
