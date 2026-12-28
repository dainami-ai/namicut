import React, { useEffect, useRef, useState } from "react";
import type { ShelfRow, ShelfSound } from "../../../packages/motion/shelf";
import { LibraryIcon, WavePlayer } from "./library-cards";

export const shelfUrl=(file:string)=>"nami-media://shelf/"+file;
const errorText=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/^Error invoking remote method 'nami:call': (?:Error: )?/,"");

/** The online list and its downloads. Leaving the Library stops an unfinished download. */
export function useShelf(workspace:string,generation:number) {
  const [items,setItems]=useState<ShelfRow[]|null>(null),[offline,setOffline]=useState(false),[error,setError]=useState("");
  const [getting,setGetting]=useState<Record<string,{request:string;done:number}>>({}),[failed,setFailed]=useState<{id:string;text:string}|null>(null);
  const [attempt,setAttempt]=useState(0),jobs=useRef(new Map<string,string>());
  useEffect(()=>{
    let live=true;setError("");
    window.nami.call("communityShelf",{fresh:attempt>0}).then((v:{items:ShelfRow[];offline:boolean})=>{if(live){setItems(v.items);setOffline(v.offline);}})
      .catch(e=>{if(live)setError(errorText(e));});
    return ()=>{live=false;};
  },[workspace,generation,attempt]);
  useEffect(()=>{
    const stop=window.nami.subscribe((e:any)=>{
      if(e?.type!=="communityProgress")return;
      setGetting(all=>{
        const id=Object.keys(all).find(k=>all[k].request===e.requestId);
        // One percent at a time is enough to see it move.
        return !id||e.done<1&&e.done-all[id].done<.01?all:{...all,[id]:{...all[id],done:e.done}};
      });
    });
    return ()=>{stop();for(const request of jobs.current.values())void window.nami.call("communityCancel",{requestId:request});jobs.current.clear();};
  },[]);
  function drop(id:string){jobs.current.delete(id);setGetting(all=>{const {[id]:_,...rest}=all;return rest;});}
  /** The library item once it is on this computer, or nothing when it was stopped or failed. */
  async function get(item:ShelfRow):Promise<string|undefined> {
    if(jobs.current.has(item.id))return;
    const request=crypto.randomUUID();
    jobs.current.set(item.id,request);setFailed(null);setGetting(all=>({...all,[item.id]:{request,done:0}}));
    try{
      const {itemId}=await window.nami.call("communityGet",{id:item.id,requestId:request});
      return jobs.current.get(item.id)===request?itemId:undefined;
    }catch(e){if(jobs.current.get(item.id)===request)setFailed({id:item.id,text:errorText(e)});}
    finally{if(jobs.current.get(item.id)===request)drop(item.id);}
  }
  function cancel(id:string){const request=jobs.current.get(id);if(!request)return;void window.nami.call("communityCancel",{requestId:request});drop(id);}
  return {items,offline,error,getting,failed,get,cancel,retry:()=>setAttempt(v=>v+1)};
}
export type Shelf=ReturnType<typeof useShelf>;

const Arrow=()=><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-5-5l5 5 5-5M4 20h16"/></svg>;
export const HaveMark=()=><span className="lib-get lib-have" role="img" aria-label="In My Library" title="In My Library"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>;
/** One mark per item: get it, how far it is, or already here. */
function Mark({item,shelf,onGet}:Get) {
  const job=shelf.getting[item.id];
  if(job)return <button className="lib-get" aria-label={"Stop getting "+item.name} title="Stop" onClick={()=>shelf.cancel(item.id)}>
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" strokeWidth="2.4"><circle cx="12" cy="12" r="9.5" stroke="var(--color-border)"/>
      <circle cx="12" cy="12" r="9.5" stroke="var(--accent)" pathLength={1} strokeDasharray="1" strokeDashoffset={1-Math.max(.04,job.done)} transform="rotate(-90 12 12)"/><rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor"/></svg></button>;
  if(item.update)return <button className="lib-update" aria-label={"Update "+item.name} onClick={()=>onGet(item)}>Update</button>;
  if(item.installed)return <HaveMark/>;
  return <button className="lib-get" aria-label={"Get "+item.name} title="Get" onClick={()=>onGet(item)}><Arrow/></button>;
}
type Get={item:ShelfRow;shelf:Shelf;onGet:(i:ShelfRow)=>void};
export const GetMark=(p:Get)=><><Mark {...p}/>{p.shelf.failed?.id===p.item.id&&<p className="lib-failed" role="alert" title={p.shelf.failed.text}>{p.shelf.failed.text}</p>}</>;
function ShelfCover({item}:{item:ShelfRow}) {
  const ref=useRef<HTMLDivElement>(null),[active,setActive]=useState(false),[ready,setReady]=useState(false);
  useEffect(()=>{
    const button=ref.current?.closest("button");
    if(!button||!item.film)return;
    let timer:number|undefined;
    const start=()=>{clearTimeout(timer);if(!matchMedia("(prefers-reduced-motion: reduce)").matches)timer=window.setTimeout(()=>setActive(true),180);};
    const stop=()=>{clearTimeout(timer);setActive(false);setReady(false);},focus=()=>{if(button.matches(":focus-visible"))start();};
    button.addEventListener("mouseenter",start);button.addEventListener("mouseleave",stop);button.addEventListener("focus",focus);button.addEventListener("blur",stop);
    return ()=>{clearTimeout(timer);button.removeEventListener("mouseenter",start);button.removeEventListener("mouseleave",stop);button.removeEventListener("focus",focus);button.removeEventListener("blur",stop);};
  },[item.film]);
  return <div ref={ref} className="library-cover">
    {item.cover&&<img src={shelfUrl(item.cover)} loading="lazy" alt="" style={ready?{visibility:"hidden"}:undefined}/>}
    {active&&<video src={shelfUrl(item.film!)} autoPlay muted loop playsInline onPlaying={()=>setReady(true)}/>}
  </div>;
}
function ShelfWave({sound}:{sound:ShelfSound}) {
  return <div className="lib-wave"><WavePlayer name={sound.name} src={shelfUrl(sound.sound)} seconds={sound.seconds} bars={sound.levels.map(v=>Math.max(1,v*.17))}/></div>;
}
const formats={landscape:"16:9",portrait:"9:16",square:"1:1"};
function ShelfCard({item,shelf,open,onGet,onAdd,working}:{item:ShelfRow;shelf:Shelf;open:(i:ShelfRow)=>void;onGet:(i:ShelfRow)=>void;onAdd:(i:ShelfRow)=>void;working:boolean}) {
  const sound=item.kind==="audio"||item.kind==="music"?item.sounds![0]:undefined,skill=item.kind==="instruction";
  return <article className={"lib-card"+(skill?" lib-skill":"")}>
    {sound?<div className="lib-open"><span className="lib-caption"><strong title={item.description}>{item.name}</strong></span></div>:
      <button className="lib-open" data-item={item.id} aria-label={item.name} onClick={()=>open(item)}>
        {skill?<span className="lib-glyph"><LibraryIcon name={item.id}/></span>:<ShelfCover item={item}/>}
        {item.kind==="style"&&item.aspect&&item.aspect!=="landscape"&&<span className="lib-format">{formats[item.aspect]}</span>}
        <span className="lib-caption"><strong>{item.name}</strong>{(item.category||skill)&&<span title={item.description}>{item.category||item.description}</span>}</span>
      </button>}
    {sound&&<ShelfWave sound={sound}/>}
    {sound&&<button className="lib-add-media" disabled={working||!!shelf.getting[item.id]} onClick={()=>onAdd(item)} aria-label={"Add "+item.name}>＋ Add</button>}
    <GetMark item={item} shelf={shelf} onGet={onGet}/>
  </article>;
}

const sections=[["style","Styles"],["instruction","Skills"],["graphic","Graphics"],["transition","Transitions"],["audio","Sound effects"],["music","Music"]] as const;
export function ShelfGrid({shelf,rows,titles,extra,...card}:{shelf:Shelf;rows:ShelfRow[];titles:boolean;/** Skills that came with the app. */extra?:React.ReactNode[];open:(i:ShelfRow)=>void;onGet:(i:ShelfRow)=>void;onAdd:(i:ShelfRow)=>void;working:boolean}) {
  const more=extra?.length?extra:undefined;
  if(!shelf.items&&!more)return shelf.error?<div className="library-empty">{shelf.error}<button onClick={shelf.retry}>Try again</button></div>:<p role="status">Loading…</p>;
  return <>
    {(shelf.offline||!shelf.items)&&<div className="library-error"><span>You are offline. Some items may not open.</span><button onClick={shelf.retry}>Try again</button></div>}
    {sections.map(([kind,title])=>{
      const items=rows.filter(i=>i.kind===kind);
      return (!!items.length||kind==="instruction"&&more)&&<section key={kind} className={"lib-section lib-"+kind}>
        {titles&&<div className="lib-heading"><h3>{title}</h3></div>}
        <div className="lib-grid">{items.map(i=><ShelfCard key={i.id} item={i} shelf={shelf} {...card}/>)}{kind==="instruction"&&more}</div>
      </section>;
    })}
    {!rows.length&&!more&&<div className="library-empty">No items match.</div>}
  </>;
}

/** Everything a person can see and hear before the item is on their computer. */
export function ShelfDetail({item,shelf,onUse,working}:{item:ShelfRow;shelf:Shelf;onUse:()=>void;working:boolean}) {
  const job=shelf.getting[item.id],tabs=[["Scenes",item.scenes?.length??0],["Sounds",item.sounds?.length??0]].filter(t=>t[1]) as [string,number][];
  const [tab,setTab]=useState("Scenes"),active=tabs.some(t=>t[0]===tab)?tab:tabs[0]?.[0];
  const required=item.inputs?.filter(i=>i.required)??[],optional=item.inputs?.filter(i=>!i.required)??[];
  return <>
    <div className={"library-style-detail"+(item.aspect==="portrait"?" lib-vertical":"")}>
      <div className="library-preview-column">{item.film?<div className="library-stage">
        <video key={item.film} src={shelfUrl(item.film)} poster={item.cover&&shelfUrl(item.cover)} aria-label={item.name+" preview"} controls autoPlay playsInline
          onPlay={()=>document.querySelectorAll<HTMLAudioElement>(".lib-wave audio").forEach(a=>a.pause())}/>
      </div>:item.cover?<div className="library-cover"><img src={shelfUrl(item.cover)} alt=""/></div>:<div className="library-cover lib-skill-cover"><LibraryIcon name={item.id}/></div>}</div>
      <div className="lib-summary">
        <h2>{item.name}</h2>
        {item.description&&<p>{item.description}</p>}
        {!!item.inputs?.length&&<div className="lib-needs">
          <h4>What you need</h4>
          {required.map((r,i)=><p key={i}>{r.label}</p>)}
          {!!optional.length&&<p className="lib-optional">Optional · {optional.map(r=>r.label).join(" · ")}</p>}
        </div>}
        <div className="library-browser-actions">
          <button className="primary lib-use" disabled={working||!!job} onClick={onUse}>{job?job.done<1?`Getting it ready ${Math.round(job.done*100)}%`:"Almost ready…":item.kind==="style"?"Use this style":item.kind==="instruction"?"Use this skill":"Use this graphic"}</button>
          {job&&<button onClick={()=>shelf.cancel(item.id)}>Cancel</button>}
        </div>
        {shelf.failed?.id===item.id&&<p role="alert">{shelf.failed.text}</p>}
      </div>
    </div>
    {!!tabs.length&&<div className="lib-parts">
      <div className="lib-tabs">{tabs.map(([name,count])=><button key={name} aria-pressed={active===name} onClick={()=>setTab(name)}>{name}<small>{count}</small></button>)}</div>
      {active==="Scenes"?<div className="lib-samples">{item.scenes!.map((s,i)=><div className="lib-sample" key={i}><div className="library-cover"><img src={shelfUrl(s.cover)} loading="lazy" alt=""/></div><span>{s.name}</span></div>)}</div>
        :<div className="lib-samples">{item.sounds!.map((s,i)=><div className="lib-sample-row" key={i}><div className="lib-row"><LibraryIcon name="motion-sound"/>{s.name}</div><ShelfWave sound={s}/></div>)}</div>}
    </div>}
  </>;
}
